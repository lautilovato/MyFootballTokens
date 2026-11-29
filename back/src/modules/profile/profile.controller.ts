import { Controller, Get, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SWAGGER_BEARER_SCHEME } from '../../shared/auth/auth.constants';
import { CurrentUser } from '../../shared/auth/current-user.decorator';
import { JwtAuthGuard } from '../../shared/auth/jwt-auth.guard';
import type { AuthenticatedUser } from '../../shared/auth/jwt-auth.guard';
import { ApiErrorFilter } from '../../shared/http/api-error.filter';
import { ProfileStatsDto } from './dto/profile-stats-response.dto';
import { ProfileService } from './profile.service';

/**
 * ATENCION: los guards van POR RUTA (05-auth research #3). Es una lectura: sin límite de
 * frecuencia. No recibe id de usuario: siempre es el de la sesión (FR-002).
 */
@ApiTags('Profile')
@Controller('profile')
@UseFilters(ApiErrorFilter)
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @Get('stats')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth(SWAGGER_BEARER_SCHEME)
  @ApiOperation({
    summary: 'Estadísticas del usuario de la sesión (FR-001 a FR-016)',
    description:
      'Resumen (saldo, portfolio a la cotización vigente, patrimonio, cartas), resultado no realizado, realizado y total, ' +
      'gasto en sobres, distribución por rareza y por posición, cartas destacadas y actividad. El valor de adquisición de una ' +
      'carta de sobre es la cotización de su jugador en el momento cero; el de una carta comprada, el precio pagado. Las cartas ' +
      'o ventas sin valor de adquisición quedan fuera de los resultados y se informan en `excludedCards` / `excludedSales`. ' +
      'Todos los números salen de una misma lectura y no hay caché.',
  })
  @ApiResponse({ status: 200, description: 'Estadísticas (ceros y listas vacías si no tiene cartas ni operaciones)', type: ProfileStatsDto })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED' })
  @ApiResponse({ status: 500, description: 'INTERNAL_ERROR' })
  async getStats(@CurrentUser() user: AuthenticatedUser): Promise<ProfileStatsDto> {
    return this.profileService.getStats(user.id);
  }
}
