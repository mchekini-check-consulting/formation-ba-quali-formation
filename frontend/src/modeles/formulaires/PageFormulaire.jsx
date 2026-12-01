import { Fragment } from 'react'

// SCRUM-235 (prototype formPage) : page d'un questionnaire ou d'un quiz telle que le répondant la verra, en lecture
// seule, sans mise en forme du texte (RG50). Séparée de l'éditeur des documents : elle sert de vignette aux cartes
// (SCRUM-235), de page et de fenêtre « Voir le modèle d'origine » (SCRUM-236), puis à la modification (SCRUM-237) et à
// ce que verra le répondant.
// `contenu` : { introduction, sections: [{ titre, questions: [{ texte, type, options, obligatoire }] }] }.
// Modes (SCRUM-236) : « lecture » (défaut) : les variables {{code}} s'affichent « [Libellé] » (libellés de
// `variables`) ; « apercu » (RG45) : elles sont remplacées par leur exemple (`exemples` : { code: exemple }).

const AVEC_OPTIONS = new Set(['choix_unique', 'choix_multiple', 'choix_unique_note', 'choix_multiple_note',
  'vrai_faux_note', 'ordre_note', 'niveau_4'])
const ECHELLES = {
  echelle_1_5: { de: 1, a: 5, min: 'Pas du tout satisfait', max: 'Très satisfait' },
  note_0_10: { de: 0, a: 10, min: 'Pas du tout', max: 'Certainement' },
}
const NIVEAUX_OBJECTIFS = ['Je ne sais pas faire', 'J’ai des notions', 'Avec de l’aide', 'Je maîtrise']
const ZONES_TEXTE = { texte_court: 'Réponse courte', nombre: 'Nombre', signature: 'Signature' }

function texteAvecVariables(texte, libelles, exemples) {
  return String(texte || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, code) => exemples?.[code] || `[${libelles[code] || code}]`)
}

const Rond = ({ carre = false }) => <span className={`pf-r${carre ? ' pf-carre' : ''}`} aria-hidden="true" />

function Reponse({ question }) {
  const { type, options = [] } = question
  if (AVEC_OPTIONS.has(type)) {
    return (
      <ul className="pf-options">
        {options.map((o, i) => <li key={i}><Rond carre={type.includes('multiple')} />{o}</li>)}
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

export function PageFormulaire({ contenu, nom, variables = [], organisme = 'Nom de l’organisme', mode = 'lecture',
  exemples = {}, libelle = nom }) {
  const libelles = Object.fromEntries(variables.map((v) => [v.code, v.libelle]))
  const valeurs = mode === 'apercu' ? exemples : null
  const sections = contenu?.sections || []
  // Numérotation continue des questions d'une partie à l'autre : numéro de la première question de chaque partie
  const debuts = sections.reduce((d, s, i) => [...d, i === 0 ? 1 : d[i - 1] + sections[i - 1].questions.length], [])
  return (
    <article className={`pf-page pf-${mode}`} aria-label={libelle}>
      <div className="pf-entete"><span className="pf-logo">LOGO</span><span>{organisme}</span></div>
      <h1>{String(nom).toUpperCase()}</h1>
      {contenu?.introduction && <p className="pf-intro">{texteAvecVariables(contenu.introduction, libelles, valeurs)}</p>}
      {sections.map((section, s) => (
        <Fragment key={s}>
          {section.titre && <h2>{section.titre}</h2>}
          {section.questions.map((question, q) => (
            <div key={q} className="pf-question">
              <p className="pf-intitule">
                <b>{debuts[s] + q}.</b> {texteAvecVariables(question.texte, libelles, valeurs)}
                {question.obligatoire && <span className="pf-obligatoire" title="Obligatoire"> *</span>}
              </p>
              <Reponse question={question} />
            </div>
          ))}
        </Fragment>
      ))}
    </article>
  )
}
