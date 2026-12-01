import { AVEC_OPTIONS } from './questions'

// SCRUM-235 / 236 (prototype ansView) : zone de réponse d'une question telle que le répondant la verra (ronds, cases,
// échelle, grille, ligne de réponse), commune à la lecture, à l'aperçu et à la modification (SCRUM-237)

const ECHELLES = {
  echelle_1_5: { de: 1, a: 5, min: 'Pas du tout satisfait', max: 'Très satisfait' },
  note_0_10: { de: 0, a: 10, min: 'Pas du tout', max: 'Certainement' },
}
const NIVEAUX_OBJECTIFS = ['Je ne sais pas faire', 'J’ai des notions', 'Avec de l’aide', 'Je maîtrise']
const ZONES_TEXTE = { texte_court: 'Réponse courte', nombre: 'Nombre', signature: 'Signature' }

export const Rond = ({ carre = false }) => <span className={`pf-r${carre ? ' pf-carre' : ''}`} aria-hidden="true" />

// `corrige` (SCRUM-239, quiz en lecture) : les bonnes réponses sont surlignées avec « Bonne réponse » ; jamais dans
// l'aperçu (ce que voit le répondant)
export function Reponse({ question, corrige = false }) {
  const { type, options = [] } = question
  if (AVEC_OPTIONS.has(type)) {
    const bonnes = corrige ? question.bonnes_reponses || [] : []
    return (
      <ul className="pf-options">
        {options.map((o, i) => (
          <li key={i} className={bonnes.includes(i) ? 'pf-bonne' : undefined}>
            <Rond carre={type.includes('multiple')} />{o}
            {bonnes.includes(i) && <span className="pf-bonne-texte">Bonne réponse</span>}
          </li>
        ))}
      </ul>
    )
  }
  const echelle = ECHELLES[type]
  if (echelle) {
    const valeurs = Array.from({ length: echelle.a - echelle.de + 1 }, (_, i) => echelle.de + i)
    return (
      <div className="pf-echelle">
        <span className="pf-echelle-bout">{echelle.min}</span>
        {valeurs.map((v) => <span key={v} className="pf-echelle-n"><Rond />{v}</span>)}
        <span className="pf-echelle-bout">{echelle.max}</span>
      </div>
    )
  }
  if (type === 'auto_evaluation_objectifs') {
    return (
      <table className="pf-grille">
        <thead><tr><th />{NIVEAUX_OBJECTIFS.map((n) => <th key={n}>{n}</th>)}</tr></thead>
        <tbody>
          {['Objectif 1', 'Objectif 2', 'Objectif 3'].map((o) => (
            <tr key={o}><td>{o}</td>{NIVEAUX_OBJECTIFS.map((n) => <td key={n}><Rond /></td>)}</tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (type === 'oui_non' || type === 'oui_non_precision') {
    return (
      <>
        <ul className="pf-options"><li><Rond />Oui</li><li><Rond />Non</li></ul>
        {type === 'oui_non_precision' && <div className="pf-zone">Précisez votre réponse</div>}
      </>
    )
  }
  if (ZONES_TEXTE[type]) return <div className="pf-zone pf-zone-courte">{ZONES_TEXTE[type]}</div>
  return <div className="pf-zone">Réponse longue</div>
}
