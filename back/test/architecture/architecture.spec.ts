// Test de arquitectura del backend (spec 17-test-arquitectura): verifica las reglas de capas
// (constitución §3) y de estructura (§7). Corre dentro de `npm test`; solo: `npm run test:arch`.
// Las reglas de dependencias están en back/.dependency-cruiser.cjs.
import {
  dependencyViolations,
  entityFileLocation,
  entityValuesOnly,
  formatViolations,
  listSourceFiles,
  moduleStructure,
  rulesWithoutScope,
  runDependencyCruiser,
  type Violation,
} from './architecture-checks';

describe('Arquitectura del backend', () => {
  let violations: Violation[];

  beforeAll(() => {
    const cruise = runDependencyCruiser();
    const files = listSourceFiles();
    violations = [
      ...rulesWithoutScope(cruise),
      ...dependencyViolations(cruise),
      ...entityFileLocation(files),
      ...moduleStructure(),
      ...entityValuesOnly(files),
    ];
  }, 60_000);

  it('cumple las reglas de §3 y §7 de la constitución', () => {
    // Todas las violaciones juntas, con regla, motivo y archivos (FR-003, FR-004).
    if (violations.length > 0) throw new Error(formatViolations(violations));
    expect(violations).toHaveLength(0);
  });
});
