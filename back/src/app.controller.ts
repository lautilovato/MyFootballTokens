import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /**
   * Respuesta mínima sin autenticación: solo confirma que el proceso responde. No toca base de
   * datos ni caché, así que un 200 acá no dice nada sobre sus dependencias. Para monitoreo están
   * `/health/live` y `/health/ready` (19-monitoreo-actuator-prometheus); esta ruta se mantiene
   * por compatibilidad.
   */
  @Get()
  @ApiOperation({ summary: 'Sonda de vida de la API' })
  @ApiResponse({ status: 200, description: 'La API está en pie', type: String })
  getHello(): string {
    return this.appService.getHello();
  }
}
