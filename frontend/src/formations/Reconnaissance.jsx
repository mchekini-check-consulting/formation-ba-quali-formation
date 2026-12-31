import { filled, TILES, visibleQs } from './catalogue'

// SCRUM-296 : bloc « Reconnaissance et document remis » de l'assistant (maquettes 2 à 4)
const SUIVI = TILES.find((t) => t.id === 'suivi')
const Requis = () => <span className="req"> *</span>

// Choix unique présenté en cartes (kind « cartes ») : boutons radio natifs, utilisables au clavier (flèches)
export function ChoixCartes({ q, valeur, onChange, err }) {
  const id = `w-${q.k}`
  return (
    <div className="q">
      <span className="ql" id={`${id}-l`}>{q.label}{q.req && <Requis />}</span>
      {q.help && <span className="help">{q.help}</span>}
      <div className={`cartes ${err ? 'err' : ''}`} role="radiogroup" aria-labelledby={`${id}-l`}>
        {q.options.map((o) => (
          <label key={o.v} className={`carte ${valeur === o.v ? 'on' : ''}`}>
            <input type="radio" name={id} value={o.v} checked={valeur === o.v} onChange={() => onChange(o.v)} />
            <b>{o.l}</b><small>{o.aide}</small>
          </label>
        ))}
      </div>
      {q.mention && <p className="mention">{q.mention}</p>}
    </div>
  )
}

// Champ texte ; aide et exemple selon la formation (modalité, type RS) ; seul : présenté comme une question
function Champ({ q, v, f, err, onChange, seul }) {
  const id = `w-${q.k}`
  const aide = typeof q.help === 'function' ? q.help(v, f) : q.help
  const exemple = q.phRS && v.reconnaissance === 'RS' ? q.phRS : q.ph
  return (
    <div className={seul ? 'q' : 'field'}>
      <label className={seul ? undefined : 'lbl'} htmlFor={id}>{q.label}{q.req && <Requis />}</label>
      {aide && <span className="help">{aide}</span>}
      <input className={`inp ${seul ? 'big' : ''} ${err ? 'err' : ''}`} id={id} value={v[q.k] || ''} placeholder={exemple} aria-invalid={err || undefined}
        onChange={(e) => onChange(q.majuscules ? e.target.value.toUpperCase() : e.target.value)} />
    </div>
  )
}

function Liste({ q, valeur, onChange }) {
  const id = `w-${q.k}`
  return (
    <div className="q"><label htmlFor={id}>{q.label}</label>
      <select className="inp big" id={id} value={valeur || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choisir…</option>{q.options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </div>
  )
}

// signale : après « Enregistrer », les réponses obligatoires vides sont en rouge (RG7)
function BlocReconnaissance({ form, onValeur, signale }) {
  const v = form.values, qs = visibleQs(SUIVI, v, form), encadres = qs.filter((q) => q.encadre)
  const props = (q) => ({ q, err: signale && q.req && !filled(v[q.k]), onChange: (x) => onValeur(q.k, x) })
  const rendre = (q) => {
    if (q.kind === 'cartes') return <ChoixCartes key={q.k} {...props(q)} valeur={v[q.k]} />
    if (q.kind === 'select') return <Liste key={q.k} {...props(q)} valeur={v[q.k]} />
    return <Champ key={q.k} {...props(q)} v={v} f={form} seul />
  }
  // Code de la fiche et certificateur (ou « Précisez ») regroupés dans un encadré sous les cartes
  return qs.map((q) => {
    if (!q.encadre) return rendre(q)
    if (q !== encadres[0]) return null
    return <div className={`encadre ${encadres.length > 1 ? 'deux' : ''}`} key="encadre">{encadres.map((x) => <Champ key={x.k} {...props(x)} v={v} f={form} />)}</div>
  })
}

export default BlocReconnaissance
