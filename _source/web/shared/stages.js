// Etapas da entrega. A ordem importa.
export const STAGES = [
  { id: 'novo', label: 'Novo pedido', customer: 'Pedido recebido', short: 'Novo' },
  { id: 'rota', label: 'Rota gerada', customer: 'Entrega confirmada', short: 'Rota gerada' },
  { id: 'indo_coleta', label: 'Indo para a coleta', customer: 'Motoboy a caminho da coleta', short: 'Indo coletar' },
  { id: 'na_coleta', label: 'Na coleta', customer: 'Motoboy chegou na coleta', short: 'Na coleta' },
  { id: 'em_rota', label: 'Indo para a entrega', customer: 'Pedido coletado · a caminho do destino', short: 'Em rota' },
  { id: 'no_destino', label: 'No destino', customer: 'Motoboy chegou no destino', short: 'No destino' },
  { id: 'entregue', label: 'Entregue', customer: 'Pedido entregue', short: 'Entregue' },
];

export const CANCELED = { id: 'cancelado', label: 'Cancelada', customer: 'Entrega cancelada', short: 'Cancelada' };

export const ACTIVE_STAGES = ['rota', 'indo_coleta', 'na_coleta', 'em_rota', 'no_destino'];
export const MOVING_STAGES = ['indo_coleta', 'na_coleta', 'em_rota', 'no_destino'];

// Próxima ação de cada etapa (botão principal do app)
export const NEXT_ACTION = {
  novo: { to: 'rota', label: 'Gerar rota e aceitar' },
  rota: { to: 'indo_coleta', label: 'Iniciar · indo para a coleta' },
  indo_coleta: { to: 'na_coleta', label: 'Cheguei na coleta' },
  na_coleta: { to: 'em_rota', label: 'Foto do pedido e sair da coleta', photo: 'coleta' },
  em_rota: { to: 'no_destino', label: 'Cheguei no destino' },
  no_destino: { to: 'entregue', label: 'Foto da entrega e finalizar', photo: 'entrega' },
};

// Status "antigo" (campo status) mantido para compatibilidade com o site e regras existentes
export const LEGACY_STATUS = {
  novo: 'Novo',
  rota: 'Em andamento',
  indo_coleta: 'Em andamento',
  na_coleta: 'Em andamento',
  em_rota: 'Em andamento',
  no_destino: 'Em andamento',
  entregue: 'Finalizado',
  cancelado: 'Cancelado',
};

export function stageOf(delivery) {
  if (!delivery) return 'novo';
  if (delivery.stage) return delivery.stage;
  const s = String(delivery.status || '').toLowerCase();
  if (s.startsWith('cancel')) return 'cancelado';
  if (s.startsWith('finaliz') || s.startsWith('entreg')) return 'entregue';
  if (s.includes('andamento')) return 'rota';
  return 'novo';
}

export function stageInfo(id) {
  return STAGES.find((s) => s.id === id) || (id === 'cancelado' ? CANCELED : STAGES[0]);
}

export function stageIndex(id) {
  return STAGES.findIndex((s) => s.id === id);
}

// Para onde o GPS deve levar nesta etapa
export function navTarget(stage) {
  return ['novo', 'rota', 'indo_coleta', 'na_coleta'].includes(stage) ? 'pickup' : 'delivery';
}
