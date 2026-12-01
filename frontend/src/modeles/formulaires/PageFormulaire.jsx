import { Fragment } from 'react'
import { PageModifiable } from './PageModifiable'
import { Reponse } from './Reponse'

// SCRUM-235 (prototype formPage) : page d'un questionnaire ou d'un quiz telle que le répondant la verra, en lecture
// seule, sans mise en forme du texte (RG50). Séparée de l'éditeur des documents : elle sert de vignette aux cartes
// (SCRUM-235), de page et de fenêtre « Voir le modèle d'origine » (SCRUM-236), puis à la modification (SCRUM-237) et à
// ce que verra le répondant.
// `contenu` : { introduction, sections: [{ titre, questions: [{ texte, type, options, obligatoire }] }] }.
// Modes (SCRUM-236) : « lecture » (défaut) : les variables {{code}} s'affichent « [Libellé] » (libellés de
// `variables`) ; « apercu » (RG45) : elles sont remplacées par leur exemple (`exemples` : { code: exemple }) ;
// « modification » (SCRUM-237, RG46) : la même page, avec des champs à la place des textes (PageModifiable).

function texteAvecVariables(texte, libelles, exemples) {
  return String(texte || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, code) => exemples?.[code] || `[${libelles[code] || code}]`)
}

export function PageFormulaire({ contenu, nom, variables = [], organisme = 'Nom de l’organisme', mode = 'lecture',
  exemples = {}, libelle = nom, ...modification }) {
  if (mode === 'modification') return <PageModifiable contenu={contenu} nom={nom} organisme={organisme} {...modification} />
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
              <Reponse question={question} corrige={mode === 'lecture'} />
            </div>
          ))}
        </Fragment>
      ))}
    </article>
  )
}
