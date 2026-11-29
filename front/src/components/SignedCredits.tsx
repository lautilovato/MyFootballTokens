interface SignedCreditsProps {
  value: number | null;
  percent?: number | null;
  unit?: string;
}

const MINUS = '\u2212';

function formatPercent(percent: number): string {
  return `${Math.abs(percent).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

/**
 * Una ganancia o una pérdida en créditos (21-metricas-avanzadas FR-018). El signo y la flecha
 * distinguen el caso sin depender del color: el color solo lo refuerza. Los lectores de pantalla
 * leen «ganancia de 60 créditos (30,0 %)» o «pérdida de …».
 */
export function SignedCredits({ value, percent = null, unit = 'créditos' }: SignedCreditsProps) {
  if (value === null) return <span className="text-slate-400">—</span>;

  const amount = Math.abs(value).toLocaleString('es-AR');
  const percentText = percent === null ? null : formatPercent(percent);

  if (value === 0) {
    return (
      <span className="text-slate-400">
        <span className="sr-only">sin cambios</span>
        <span aria-hidden="true">
          ±0 {unit}
          {percentText !== null && ` (${percentText})`}
        </span>
      </span>
    );
  }

  const gain = value > 0;
  const sign = gain ? '+' : MINUS;
  const label = `${gain ? 'ganancia' : 'pérdida'} de ${amount} ${unit}${percentText === null ? '' : ` (${percentText})`}`;

  // El texto visible va oculto a los lectores de pantalla, que leen la frase completa.
  return (
    <span className={`inline-flex items-baseline gap-1 ${gain ? 'text-neon-green' : 'text-error-red'}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">{gain ? '▲' : '▼'}</span>
      <span aria-hidden="true">
        {sign}
        {amount} {unit}
        {percentText !== null && ` (${sign}${percentText})`}
      </span>
    </span>
  );
}
