import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SignedCredits } from '../SignedCredits';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(node: ReactNode) {
  act(() => root.render(node));
}

const visible = () => [...container.querySelectorAll('[aria-hidden="true"]')].map((el) => el.textContent).join(' ');
const spoken = () => container.querySelector('.sr-only')?.textContent;

/** 21-metricas-avanzadas FR-018: ganancia y pérdida se distinguen sin depender del color. */
describe('SignedCredits', () => {
  it('una ganancia lleva +, ▲ y se lee como ganancia', () => {
    render(<SignedCredits value={60} percent={30} />);
    expect(visible()).toBe('▲ +60 créditos (+30,0 %)');
    expect(spoken()).toBe('ganancia de 60 créditos (30,0 %)');
  });

  it('una pérdida lleva el signo menos, ▼ y se lee como pérdida', () => {
    render(<SignedCredits value={-1500} percent={-20} />);
    expect(visible()).toBe('▼ −1.500 créditos (−20,0 %)');
    expect(spoken()).toBe('pérdida de 1.500 créditos (20,0 %)');
  });

  it('sin cambios muestra ±0', () => {
    render(<SignedCredits value={0} percent={0} />);
    expect(visible()).toBe('±0 créditos (0,0 %)');
    expect(spoken()).toBe('sin cambios');
  });

  it('sin porcentaje no muestra paréntesis', () => {
    render(<SignedCredits value={150} percent={null} />);
    expect(visible()).toBe('▲ +150 créditos');
    expect(spoken()).toBe('ganancia de 150 créditos');
  });

  it('un valor nulo se muestra como «—»', () => {
    render(<SignedCredits value={null} />);
    expect(container.textContent).toBe('—');
  });

  it('el texto distingue ganancia de pérdida aunque se ignoren los colores', () => {
    render(<SignedCredits value={60} />);
    const gain = container.textContent;
    render(<SignedCredits value={-60} />);
    expect(container.textContent).not.toBe(gain);
  });
});
