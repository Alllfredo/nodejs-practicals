import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { accountUrl, testMode, internalSecret, lab } from './config';
import { LoginDto, RefreshDto } from './dto';
import { tokens, verifyToken } from './security';
import { Cache } from './transport';

export class Authentication {
  constructor(readonly cache: Cache) {}
  async account(path: string, body?: unknown): Promise<Record<string, string>> {
    const response = await fetch(accountUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-internal-key': internalSecret },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {
      throw new ServiceUnavailableException('Account недоступен');
    });
    if (response.status === 401 || response.status === 404)
      throw new UnauthorizedException('Пользователь или пароль не подтверждён');
    if (!response.ok) throw new ServiceUnavailableException('Ошибка Account');
    return response.json() as Promise<Record<string, string>>;
  }
  async login(dto: LoginDto) {
    // Проверка пароля обязательна даже при попадании в кеш.
    const checked = await this.account('/internal/verification', dto);
    let userId = await this.cache.get(dto.login);
    if (userId) {
      this.cache.hits++;
      console.log(`[cache HIT] ${dto.login}`);
    } else {
      this.cache.misses++;
      console.log(`[cache MISS] ${dto.login}`);
      const user = await this.account('/user/' + checked.userId);
      userId = user.userId;
      await this.cache.set(dto.login, userId);
    }
    return tokens({ userId, login: dto.login });
  }
  async refresh(dto: RefreshDto) {
    const payload = verifyToken(dto.refresh, 'refresh');
    const user = await this.account('/user/' + payload.userId);
    return tokens({ userId: user.userId, login: user.login });
  }
}

export function authController(service: Authentication) {
  @ApiTags('Auth вход и токены')
  @Controller()
  class AuthController {
    @Get('health') health() {
      return { service: 'auth', lab, mode: testMode ? 'testMode' : 'HTTP Redis', ok: true };
    }
    @Post('login') login(@Body() dto: LoginDto) {
      return service.login(dto);
    }
    @Post('refresh/token') refresh(@Body() dto: RefreshDto) {
      return service.refresh(dto);
    }
    @Get('cache/:login') async cache(@Param('login') login: string) {
      return {
        enabled: lab >= 2,
        transport: testMode ? 'testMode Map' : 'Redis',
        key: `user:${login}`,
        userId: await service.cache.get(login),
        hits: service.cache.hits,
        misses: service.cache.misses,
        ttlSeconds: 300,
      };
    }
  }
  return AuthController;
}
