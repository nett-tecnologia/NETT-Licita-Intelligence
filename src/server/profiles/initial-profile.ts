/**
 * Perfil de busca inicial da Nett (ADR-026): portfólio de TI conforme o CNAE (consultoria em TI, suporte,
 * tratamento de dados) e as categorias do dicionário Nett (LGPD, auditoria/ISO, software, dados/IA, segurança).
 * Ajustável depois pela API/tela de perfis. Termos em minúsculas; busca em objeto e itens.
 */
import type { SearchProfileCreate } from './dto';

export const NETT_INITIAL_PROFILE: SearchProfileCreate = {
  name: 'Nett — portfólio de TI (inicial)',
  includeTerms: [
    'lgpd', 'proteção de dados', 'encarregado de dados', 'dpo',
    'auditoria de ti', 'auditoria de sistemas', 'iso 27001', 'iso 9001', 'governança de ti', 'compliance', 'gestão de riscos',
    'desenvolvimento de software', 'desenvolvimento de sistemas', 'fábrica de software', 'sustentação de sistemas', 'manutenção de sistemas',
    'business intelligence', 'ciência de dados', 'inteligência artificial', 'análise de dados',
    'segurança da informação', 'segurança cibernética', 'teste de intrusão', 'pentest',
    'consultoria em tecnologia da informação', 'suporte técnico em ti', 'hospedagem', 'computação em nuvem',
  ],
  excludeTerms: ['obra', 'pavimentação', 'merenda', 'gêneros alimentícios', 'medicamento', 'combustível', 'veículo', 'uniforme'],
  ufs: [],
  modalityCodes: [],
  minValue: null,
  maxValue: null,
  sourceKeys: [],
  segments: [],
  cnaeCodes: [],
  cities: [],
  minScore: 50,
  alertChannel: 'in_app',
  active: true,
};
