import { Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';

/** Verificación de la base de datos para la sonda de disponibilidad (19 research #7). */
@Injectable()
export class MonitoringRepository {
  constructor(private readonly em: EntityManager) {}

  /** `select 1` por la conexión del ORM; rechaza si PostgreSQL no responde. */
  async pingDatabase(): Promise<void> {
    await this.em.getConnection().execute('select 1');
  }
}
