import refCopa from '../assets/referencias/copa.avif';
import refQuarto from '../assets/referencias/quarto.avif';
import refSala from '../assets/referencias/sala.avif';
import refVaranda from '../assets/referencias/varanda.avif';
// MOCKUP do checklist (ambientes → itens). Na versão real vem de ambientes/itens/tipo_vistoria_itens.
import type { Unidade } from './unidades';

export type Item = { id: string; nome: string; critico?: boolean; foto?: boolean; orientacao?: string; qtde?: number; pedido?: string };   // pedido: observação da gestão ao agendar
/** `ref`: foto de referência do ambiente (RF-07). */
export type Ambiente = { id: string; nome: string; icon: string; ref?: string; itens: Item[] };

const QUARTO: Ambiente = {
  id: 'quarto', nome: 'Quarto', icon: 'solar:bed-linear', ref: refQuarto, itens: [
    { id: 'cama', nome: 'Cama arrumada e roupa de cama', critico: true, foto: true },
    { id: 'ar', nome: 'Ar-condicionado (quente e frio)', critico: true },
    { id: 'blackout', nome: 'Cortinas e blackout' },
    { id: 'cofre', nome: 'Cofre funcionando' },
    { id: 'cabides', nome: 'Roupões e cabides', foto: true },
  ],
};
const BANHEIRO: Ambiente = {
  id: 'banheiro', nome: 'Banheiro', icon: 'solar:bath-linear', itens: [
    { id: 'ducha', nome: 'Ducha com pressão e água quente', critico: true },
    { id: 'box', nome: 'Limpeza do box e louças', critico: true, foto: true },
    { id: 'toalhas', nome: 'Toalhas de banho e rosto', foto: true },
    { id: 'amenities', nome: 'Amenities repostos' },
  ],
};
const SALA: Ambiente = {
  id: 'sala', nome: 'Sala', icon: 'solar:sofa-linear', ref: refSala, itens: [
    { id: 'sofa', nome: 'Sofá e almofadas' },
    { id: 'tv', nome: 'TV, controle e streaming' },
    { id: 'frigobar', nome: 'Frigobar abastecido', foto: true },
  ],
};
const COZINHA: Ambiente = {
  id: 'cozinha', nome: 'Copa', icon: 'solar:cup-hot-linear', ref: refCopa, itens: [
    { id: 'cafeteira', nome: 'Cafeteira e cápsulas' },
    { id: 'tacas', nome: 'Taças e utensílios', foto: true },
  ],
};
const VARANDA: Ambiente = {
  id: 'varanda', nome: 'Varanda', icon: 'solar:home-2-linear', ref: refVaranda, itens: [
    { id: 'mobiliario', nome: 'Mobiliário externo' },
    { id: 'limpeza-varanda', nome: 'Limpeza do piso e guarda-corpo' },
  ],
};

/** Ordem física do percurso. */
export function checklistDa(u: Unidade): Ambiente[] {
  if (u.tipo === 'Chalé') return u.ambientes >= 5 ? [VARANDA, SALA, COZINHA, QUARTO, BANHEIRO] : [VARANDA, SALA, QUARTO, BANHEIRO];
  if (u.tipo === 'Suíte') return [SALA, QUARTO, BANHEIRO];
  return [QUARTO, BANHEIRO];
}

/** Respostas sem divergência. As demais exigem foto e observação (T11). */
export const RESPOSTAS_OK = ['OK', 'Igual', 'N/A'];

export function itemDa(u: Unidade, itemId: string): { item: Item; ambiente: Ambiente } | undefined {
  for (const ambiente of checklistDa(u)) {
    const item = ambiente.itens.find((i) => i.id === itemId);
    if (item) return { item, ambiente };
  }
}
