// Acha endereço, valor e forma de pagamento no texto lido da comanda.
// Comandas de restaurante variam muito: tudo aqui é "melhor palpite" e sempre passa pela tela de conferência.

const STREET = /\b(rua|r\.|av\.?|avenida|alameda|al\.|travessa|tv\.|rodovia|rod\.|estrada|estr\.|servid[aã]o|serv\.|pra[cç]a|largo|via|beco|loteamento|lot\.|condom[ií]nio|cond\.)\s+\S/i;
const LABEL_ADDR = /^\s*(endere[cç]o(\s+de\s+entrega)?|end\.?|entregar\s+em|local(\s+de\s+entrega)?|logradouro)\s*[:\-–]\s*/i;
const LABEL = (name) => new RegExp(`^\\s*(${name})\\s*[:\\-–.]?\\s*`, 'i');
const MONEY = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+[.,]\d{2})/i;

export function moneyToNumber(s) {
  if (s == null) return null;
  const t = String(s).trim().replace(/[^\d.,]/g, '');
  if (!t) return null;
  // "1.234,56" → 1234.56 · "52,00" → 52 · "52.00" → 52
  const n = /,\d{1,2}$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function clean(line) {
  return line
    .replace(/\s+/g, ' ')
    .replace(/[|_*#=~-]{2,}/g, ' ')
    .replace(/^[^\p{L}\p{N}(]+/u, '') // sujeira de leitura no começo da linha ("|. Complemento")
    .replace(/\s[|:=;]+(?=\s|$)/g, '') // sinais soltos (" : ", " | ")
    .replace(/\s*[-–][.,:;]+/g, ' -') // "89 -. Centro" → "89 - Centro"
    .replace(/([,.])[.,]+/g, '$1') // ",." → ","
    .replace(/[.,;:]+(?=\s+[-–]\s)/g, '') // "Blumenau. - SC"
    .replace(/\s+[.,:;]+(?=\s|$)/g, '') // pontos soltos
    .replace(/(?:\s+[A-Za-z]){2,}\s*$/, '') // letras soltas no fim ("Blumenau E E")
    .replace(/^(r|av|al|tv|rod)[:,;]\s*/i, '$1. ') // "R: São Paulo" → "R. São Paulo"
    .replace(/[\s\-–.,:;|=]+$/, '') // sujeira no fim
    .trim();
}

function valueAfter(lines, re) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (!m) continue;
    const rest = lines[i].slice(m[0].length).trim();
    if (rest) return rest;
    if (lines[i + 1] && !/:/.test(lines[i + 1])) return lines[i + 1].trim();
  }
  return '';
}

export function parseComanda(raw) {
  const lines = String(raw || '').split(/\r?\n/).map(clean).filter(Boolean);
  const out = { street: '', number: '', district: '', complement: '', reference: '', city: '', customer: '', phone: '', total: null, payment: '', changeFor: null, raw: String(raw || '') };

  /* ---------- Endereço ---------- */
  let addrLine = '';
  let addrIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LABEL_ADDR);
    if (m) {
      addrLine = lines[i].slice(m[0].length).trim() || lines[i + 1] || '';
      addrIdx = addrLine === lines[i + 1] ? i + 1 : i;
      break;
    }
  }
  if (!addrLine) {
    addrIdx = lines.findIndex((l) => STREET.test(l) && !/^(cliente|nome)\b/i.test(l));
    if (addrIdx >= 0) addrLine = lines[addrIdx];
  }
  // Algumas comandas quebram a linha logo após o número: junta a próxima se for bairro/complemento sem rótulo.
  if (addrLine && addrIdx >= 0 && !/\d/.test(addrLine) && lines[addrIdx + 1] && /^\s*(n[ºo°.]?\s*)?\d+/i.test(lines[addrIdx + 1])) {
    addrLine += `, ${lines[addrIdx + 1]}`;
  }

  if (addrLine) {
    let a = addrLine.replace(/^(r|av|al|tv|rod)[:,;]\s*/i, '$1. ');
    // número: ", 123" / " nº 123" / " n 123" / " 123 -"
    const num = a.match(/(?:,|\s)\s*(?:n[ºo°.]?\s*)?(\d{1,6}[a-z]?)\b(?!\s*(?:km|m\b))/i);
    if (num) out.number = num[1];
    const parts = a.split(/\s+[-–]\s+|,\s*/).map((s) => s.trim()).filter(Boolean);
    out.street = (parts[0] || a).replace(/\s*(?:n[ºo°.]?\s*)?\d{1,6}[a-z]?\s*$/i, '').trim();
    // o resto (sem o número) costuma ser bairro / complemento / cidade
    const tail = parts.slice(1)
      .map((p) => p.replace(/^(?:n[ºo°.]?\s*)?\d{1,6}[a-z]?\b\s*/i, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').trim())
      .filter((p) => /\p{L}{2,}/u.test(p));
    for (const p of tail) {
      if (/^(ap|apto|apartamento|bloco|bl|casa|sala|fundos|torre|lote|cond)/i.test(p)) out.complement = out.complement || p;
      else if (/\b(sc|santa catarina)\b|\b\d{5}-?\d{3}\b/i.test(p)) out.city = out.city || p.replace(/\b\d{5}-?\d{3}\b/, '').replace(/[\/-]\s*sc\b/i, '').trim();
      else if (!out.district) out.district = p;
    }
  }

  out.district = valueAfter(lines, LABEL('bairro')) || out.district;
  // Bairro sem rótulo na linha de baixo do endereço (ex.: "Av. Martin Luther 555" / "Victor Konder")
  const next = addrIdx >= 0 ? lines[addrIdx + 1] : '';
  if (!out.district && next && !/[:\d$]/.test(next) && next.length <= 30 && !/\b(sc|blumenau)\b/i.test(next) && /^[a-zà-ú\s.'-]+$/i.test(next)) {
    out.district = next;
  }
  out.complement = valueAfter(lines, LABEL('complemento|compl\\.?|comp\\.?|apto|apartamento')) || out.complement;
  out.reference = valueAfter(lines, LABEL('refer[eê]ncia|ref\\.?|ponto de refer[eê]ncia|obs(?:erva[cç][aã]o)?\\.?(?: do endere[cç]o)?'));
  const numLabel = valueAfter(lines, LABEL('n[uú]mero|n[ºo°]'));
  if (!out.number && /^\d/.test(numLabel)) out.number = numLabel.match(/^\d+[a-z]?/i)[0];
  const cityLabel = valueAfter(lines, LABEL('cidade|munic[ií]pio'));
  if (cityLabel) out.city = cityLabel.replace(/[\/-]\s*sc\b.*$/i, '').trim();

  out.customer = valueAfter(lines, LABEL('cliente|nome|destinat[aá]rio')).replace(/\(?\d{2}\)?\s*9?\d{4}-?\d{4}.*/, '').trim();
  const phone = String(raw || '').match(/\(?\b(\d{2})\)?\s*(9?\s?\d{4})[\s.-]?(\d{4})\b/);
  if (phone) out.phone = `(${phone[1]}) ${phone[2].replace(/\s/g, '')}-${phone[3]}`;

  /* ---------- Valor total ---------- */
  // Preferência: "total a pagar"/"valor a receber"/"cobrar" > "total" (sem "sub"); usa a ÚLTIMA ocorrência.
  const pick = (re) => {
    let v = null;
    lines.forEach((l, i) => {
      if (!re.test(l) || /sub\s*-?\s*total/i.test(l)) return;
      const m = l.match(MONEY) || (lines[i + 1] || '').match(MONEY);
      if (m) v = moneyToNumber(m[1]);
    });
    return v;
  };
  out.total = pick(/(a\s+pagar|a\s+receber|a\s+cobrar|cobrar\s+do\s+cliente|valor\s+a\s+)/i) ?? pick(/\btotal\b/i) ?? pick(/^\s*valor\b/i);

  /* ---------- Pagamento ---------- */
  const text = lines.join('\n').toLowerCase().replace(/[:;|=]/g, ' ').replace(/[ \t]+/g, ' ');
  const troco = text.match(/troco\s*(?:para|pra|p\/|p\.)?\s*:?\s*(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:[.,]\d{2})?)/i);
  if (troco) out.changeFor = moneyToNumber(troco[1].includes(',') || troco[1].includes('.') ? troco[1] : `${troco[1]},00`);
  if (/(pago\s+(online|pelo\s+app|no\s+app|via)|j[aá]\s+pago|pagamento\s+online|pago\s+com\s+pix|pix\s*[-–(]?\s*pago|pedido\s+pago|n[aã]o\s+cobr)/i.test(text)) out.payment = 'pago';
  else if (/dinheiro|esp[eé]cie|troco/i.test(text)) out.payment = 'dinheiro';
  else if (/cart[aã]o|cr[eé]dito|d[eé]bito|maquin|m[aá]quina|\bpos\b|vale.?refei|voucher|ticket|sodexo|alelo|vr\b/i.test(text)) out.payment = 'maquininha';
  else if (/\bpix\b/i.test(text)) out.payment = 'pix';

  return out;
}

// Texto para buscar no mapa / abrir no GPS.
export function addressQuery(a, fallbackCity = 'Blumenau') {
  const city = a.city || fallbackCity;
  const street = String(a.street || '')
    .replace(/^r\.\s*/i, 'Rua ').replace(/^av\.?\s+/i, 'Avenida ').replace(/^al\.\s*/i, 'Alameda ')
    .replace(/^tv\.\s*/i, 'Travessa ').replace(/^rod\.\s*/i, 'Rodovia ').replace(/^estr\.\s*/i, 'Estrada ').replace(/^serv\.\s*/i, 'Servidão ');
  return [street && a.number ? `${street}, ${a.number}` : street, a.district, city ? `${city} - SC` : '']
    .filter(Boolean).join(', ');
}
