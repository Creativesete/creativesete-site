// Cloudflare Pages Function: recebe as respostas da página de NPS
// (proposals.creativesete.com/opiniav4xfl/) e regista-as no CRM (crm.creativesete.com).
//
// O link enviado a cada cliente leva ?c=<id da ficha no CRM>&n=<primeiro nome>.
//   tipo "nota":   linha na cronologia da ficha (kind "nps") com a nota e o comentário.
//                  Nota de 0 a 6: tarefa de prioridade Alta para o Lucas ligar ao cliente.
//                  Sem ficha válida no link: tarefa para o Lucas com a resposta, para nada se perder.
//   tipo "google": linha na cronologia a dizer que o cliente abriu a avaliação no Google.
//
// Variáveis de ambiente (as mesmas da aprovacao.js): CRM_ACCESS_ID, CRM_ACCESS_SECRET.

const CRM = 'https://crm.creativesete.com';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Lisbon' });
const limpa = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function crm(env, method, path, body) {
  const r = await fetch(CRM + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'CF-Access-Client-Id': env.CRM_ACCESS_ID,
      'CF-Access-Client-Secret': env.CRM_ACCESS_SECRET,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) { const e = new Error(`CRM ${r.status}`); e.status = r.status; throw e; }
  return r.json().catch(() => ({}));
}

const grupo = (n) => (n >= 9 ? 'promotor' : n >= 7 ? 'neutro' : 'detrator');

export async function onRequestPost({ request, env }) {
  const origem = request.headers.get('origin') || '';
  if (origem && !/^https:\/\/(proposals\.)?creativesete\.com$/.test(origem)) return json({ ok: false }, 403);

  let d;
  try { d = await request.json(); } catch { return json({ ok: false, erro: 'pedido inválido' }, 400); }
  const tipo = d.tipo === 'google' ? 'google' : d.tipo === 'nota' ? 'nota' : null;
  if (!tipo) return json({ ok: false, erro: 'tipo em falta' }, 400);
  const nota = Number.isInteger(d.nota) && d.nota >= 0 && d.nota <= 10 ? d.nota : null;
  if (tipo === 'nota' && nota === null) return json({ ok: false, erro: 'nota em falta' }, 400);
  const comentario = String(d.comentario || '').trim().slice(0, 4000);
  const nome = limpa(d.nome, 120);
  const cliente = /^[0-9a-f]{32}$|^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(d.cliente || '')) ? String(d.cliente) : '';

  if (!env.CRM_ACCESS_ID || !env.CRM_ACCESS_SECRET) return json({ ok: false, crm: false, erro: 'sem ligação ao CRM' }, 503);

  // A ficha só conta se existir mesmo no CRM
  let ficha = null;
  if (cliente) {
    try { ficha = (await crm(env, 'GET', `/api/contacts/${cliente}`)).contact || null; } catch { ficha = null; }
  }
  const quem = nome || (ficha && (ficha.contact_person || ficha.company || ficha.name)) || 'Sem nome';

  try {
    if (tipo === 'google') {
      if (ficha) await crm(env, 'POST', `/api/contacts/${cliente}/activities`, {
        date: hoje(), kind: 'nps', text: `Abriu a avaliação no Google pela página de NPS${comentario ? ' com o texto já escrito' : ''}.`,
      });
      return json({ ok: true, crm: !!ficha });
    }

    const resumo = `NPS ${nota}/10 (${grupo(nota)})${nome ? ` · ${nome}` : ''}${comentario ? ` · ${limpa(comentario, 500)}` : ''}`;
    if (ficha) {
      await crm(env, 'POST', `/api/contacts/${cliente}/activities`, { date: hoje(), kind: 'nps', text: resumo });
      if (nota <= 6) await crm(env, 'POST', '/api/tasks', {
        title: limpa(`Ligar a ${quem}: deu ${nota}/10 no NPS`, 300), owner: 'Lucas', priority: 'Alta', due: hoje(), area: 'Gestão',
        notes: `${ficha.name || ''}\n${comentario || 'Sem comentário.'}`.trim(),
      });
    } else {
      await crm(env, 'POST', '/api/tasks', {
        title: limpa(`NPS sem ficha: ${quem} deu ${nota}/10`, 300), owner: 'Lucas', priority: nota <= 6 ? 'Alta' : 'Média', due: hoje(), area: 'Gestão',
        notes: `Resposta pela página de NPS sem ficha do CRM no link. Ligar à ficha certa.\n${comentario || 'Sem comentário.'}`,
      });
    }
    return json({ ok: true, crm: true });
  } catch (err) {
    return json({ ok: false, crm: false, erro: String(err.message || err) }, 502);
  }
}
