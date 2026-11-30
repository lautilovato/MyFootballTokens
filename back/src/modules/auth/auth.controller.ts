import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AUTH_ENV,
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_TTL_SECONDS,
} from '../../shared/auth/auth.constants';
import { AuthService } from './auth.service';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

/**
 * El límite de intentos se aplica solo acá, no al resto de la API (FR-013,
 * research #7). Es por IP: limitar por email permitiría bloquear la cuenta
 * de otro a voluntad, convirtiendo la defensa en una denegación de servicio.
 *
 * `ThrottlerGuard` es el que aplica el límite: sin él, `@Throttle` solo declara metadata y no
 * limitaba nada. Cada ruta (`register`, `login`) tiene su propio contador. Los valores salen de
 * `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_TTL` y se leen en cada pedido, como en el mercado: así
 * no dependen de que `dotenv` haya corrido al cargar el módulo y los e2e pueden ajustarlos.
 */
const AUTH_THROTTLE = {
  default: {
    limit: () => Number(process.env[AUTH_ENV.rateLimitMax] ?? DEFAULT_RATE_LIMIT_MAX),
    ttl: () => Number(process.env[AUTH_ENV.rateLimitTtl] ?? DEFAULT_RATE_LIMIT_TTL_SECONDS) * 1000,
  },
};

@ApiTags('Auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
@Throttle(AUTH_THROTTLE)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({ summary: 'Registra una cuenta nueva y devuelve la sesión iniciada' })
  @ApiResponse({ status: 201, description: 'Cuenta creada', type: AuthResponseDto })
  @ApiResponse({ status: 400, description: 'Entrada inválida' })
  @ApiResponse({ status: 409, description: 'Ya existe una cuenta con ese email' })
  @ApiResponse({ status: 429, description: 'Se superó el límite de peticiones' })
  async register(@Body() dto: RegisterDto): Promise<AuthResponseDto> {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Inicia sesión y emite la credencial' })
  @ApiResponse({ status: 200, description: 'Sesión iniciada', type: AuthResponseDto })
  @ApiResponse({ status: 400, description: 'Entrada inválida' })
  @ApiResponse({
    status: 401,
    description: 'Credenciales inválidas — mismo cuerpo para email inexistente y contraseña incorrecta',
  })
  @ApiResponse({ status: 429, description: 'Se superó el límite de peticiones' })
  async login(@Body() dto: LoginDto): Promise<AuthResponseDto> {
    return this.authService.login(dto);
  }
}
