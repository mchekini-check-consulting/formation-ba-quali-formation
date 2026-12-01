import { Fragment, useEffect, useRef } from 'react'
import Icone from '../../components/Icone'
import {
  AVEC_OPTIONS, ajouterQuestion, ajouterReponse, changerType, deplacerPartie, deplacerQuestion, dupliquerQuestion,
  erreurQuestion, modifier, supprimerPartie, supprimerQuestion, supprimerReponse, TYPES_QUESTIONNAIRE, TYPES_QUIZ,
} from './questions'
import { Reponse } from './Reponse'

// SCRUM-237 (maquette SCRUM-237-1, prototype vBuilder, RG46, RG48, RG50) : la page du formulaire en mode
// modification. Même présentation que la lecture (PageFormulaire), mais chaque texte est un champ sans bordure qu'on
// modifie directement : titre (seulement si `titreModifiable`, RG46 ter), introduction, titres de partie, questions,
// réponses. Au survol d'une question : barre « type de réponse, Obligatoire, Monter, Descendre, Dupliquer,
// Supprimer ». Pas de mise en forme du texte (RG50). Les variables restent écrites {{code}} (RG52).
// `onContenu(contenu)` / `onNom(nom)` : chaque modification ; `onPosition({ s, q })` : question où se trouve le curseur
// (« Ajouter une question » du panneau) ; `onChamp(chemin, champ)` : dernier texte cliqué (insertion d'une variable).
// `afficherErreurs` : encadrés rouges, seulement après un « Enregistrer » refusé (RG46 bis).
// `selectionnerTitre` (SCRUM-238, RG53) : titre « Nouveau … » sélectionné à l'ouverture, pour être remplacé.

// Hauteur d'un texte : une ligne par 70 caractères environ, plus ses retours à la ligne (prototype autoRows)
const lignes = (texte) => Math.max(1, Math.ceil(String(texte || '').length / 70) + String(texte || '').split('\n').length - 1)

function BoutonIcone({ icone, libelle, titre, onClick, disabled = false }) {
  return (
    <button type="button" className="pm-ib" aria-label={libelle} title={titre} onClick={onClick} disabled={disabled}>
      <Icone nom={icone} taille={16} />
    </button>
  )
}

export function PageModifiable({ contenu, nom, organisme, titreModifiable = false, afficherErreurs = false,
  selectionnerTitre = false, onContenu, onNom, onPosition = () => {}, onChamp = () => {} }) {
  const titre = useRef(null)
  useEffect(() => {
    if (selectionnerTitre) {
      titre.current?.focus()
      titre.current?.select()
    }
  }, [selectionnerTitre])
  const sections = contenu.sections
  const debuts = sections.reduce((d, s, i) => [...d, i === 0 ? 1 : d[i - 1] + sections[i - 1].questions.length], [])
  const champ = (chemin, autres = {}) => ({
    value: chemin.reduce((o, cle) => o[cle], contenu) ?? '',
    onChange: (e) => onContenu(modifier(contenu, chemin, e.target.value)),
    onFocus: (e) => onChamp(chemin, e.target),
    ...autres,
  })
  // Type d'une question hors liste (ex. quiz avant SCRUM-239) : affiché avec son nom
  const types = (type) => (TYPES_QUESTIONNAIRE.some(([t]) => t === type) ? TYPES_QUESTIONNAIRE
    : [...TYPES_QUESTIONNAIRE, TYPES_QUIZ.find(([t]) => t === type) || [type, type]])

  return (
    <article className="pf-page pf-modification" aria-label={nom}>
      <div className="pf-entete"><span className="pf-logo">LOGO</span><span>{organisme}</span></div>
      <input ref={titre} className="pm-titre" aria-label="Titre" value={nom} disabled={!titreModifiable} maxLength={200}
        title={titreModifiable ? undefined : 'Le titre d’un modèle fourni ne se modifie pas'}
        onChange={(e) => onNom(e.target.value)} />
      <textarea className="pm-champ pf-intro" aria-label="Texte d’introduction" placeholder="Texte d’introduction (facultatif)"
        rows={lignes(contenu.introduction)} {...champ(['introduction'])} />
      {sections.map((section, s) => (
        <Fragment key={s}>
          <div className="pm-partie">
            <input className="pm-champ pm-partie-titre" aria-label={`Titre de la partie ${s + 1}`} placeholder="Titre de la partie"
              {...champ(['sections', s, 'titre'])} />
            <span className="pm-actions">
              <BoutonIcone icone="haut" libelle="Monter la partie" titre="Monter la partie" disabled={s === 0}
                onClick={() => onContenu(deplacerPartie(contenu, s, -1))} />
              <BoutonIcone icone="chev" libelle="Descendre la partie" titre="Descendre la partie" disabled={s === sections.length - 1}
                onClick={() => onContenu(deplacerPartie(contenu, s, 1))} />
              <BoutonIcone icone="trash" libelle="Supprimer la partie" disabled={sections.length < 2}
                titre="Supprimer la partie (ses questions vont dans la partie voisine)"
                onClick={() => onContenu(supprimerPartie(contenu, s))} />
            </span>
          </div>
          {section.questions.map((question, q) => {
            const n = debuts[s] + q
            const position = { s, q }
            const erreur = afficherErreurs ? erreurQuestion(question) : null
            const premiere = s === 0 && q === 0
            const derniere = s === sections.length - 1 && q === section.questions.length - 1
            const deplacer = (sens) => {
              const { contenu: nouveau, position: arrivee } = deplacerQuestion(contenu, position, sens)
              onContenu(nouveau)
              onPosition(arrivee)
            }
            return (
              <div key={q} className={`pm-question${erreur ? ' pm-erreur' : ''}`} onFocus={() => onPosition(position)}>
                <div className="pm-barre">
                  <select aria-label={`Type de réponse de la question ${n}`} value={question.type}
                    onChange={(e) => onContenu(changerType(contenu, position, e.target.value))}>
                    {types(question.type).map(([code, libelle]) => <option key={code} value={code}>{libelle}</option>)}
                  </select>
                  <label className="pm-obligatoire">
                    <input type="checkbox" role="switch" checked={question.obligatoire}
                      onChange={(e) => onContenu(modifier(contenu, ['sections', s, 'questions', q, 'obligatoire'], e.target.checked))} />
                    <span aria-hidden="true" />Obligatoire
                  </label>
                  <span className="pm-actions">
                    <BoutonIcone icone="haut" libelle={`Monter la question ${n}`} titre="Monter" disabled={premiere} onClick={() => deplacer(-1)} />
                    <BoutonIcone icone="chev" libelle={`Descendre la question ${n}`} titre="Descendre" disabled={derniere} onClick={() => deplacer(1)} />
                    <BoutonIcone icone="copie" libelle={`Dupliquer la question ${n}`} titre="Dupliquer"
                      onClick={() => onContenu(dupliquerQuestion(contenu, position))} />
                    <BoutonIcone icone="trash" libelle={`Supprimer la question ${n}`} titre="Supprimer"
                      onClick={() => onContenu(supprimerQuestion(contenu, position))} />
                  </span>
                </div>
                <div className="pm-intitule">
                  <span className="pm-numero">{n}.</span>
                  <textarea className="pm-champ pm-texte" aria-label={`Question ${n}`} placeholder="Saisissez la question"
                    rows={lignes(question.texte)} {...champ(['sections', s, 'questions', q, 'texte'])} />
                  {question.obligatoire && <span className="pf-obligatoire" title="Obligatoire">*</span>}
                </div>
                {AVEC_OPTIONS.has(question.type)
                  ? (
                    <div className="pm-options">
                      {question.options.map((_, r) => (
                        <div key={r} className="pm-option">
                          <span className={`pf-r${question.type.includes('multiple') ? ' pf-carre' : ''}`} aria-hidden="true" />
                          <input className="pm-champ" aria-label={`Réponse ${r + 1} de la question ${n}`} placeholder={`Réponse ${r + 1}`}
                            {...champ(['sections', s, 'questions', q, 'options', r])} />
                          <button type="button" className="pm-x" aria-label={`Supprimer la réponse ${r + 1}`} title="Supprimer la réponse"
                            onClick={() => onContenu(supprimerReponse(contenu, position, r))}>×</button>
                        </div>
                      ))}
                      <button type="button" className="pm-lien" onClick={() => onContenu(ajouterReponse(contenu, position))}>
                        + Ajouter une réponse
                      </button>
                    </div>
                  )
                  : <div className="pm-reponse"><Reponse question={question} /></div>}
                {erreur && <p className="pm-raison" role="alert">{erreur}</p>}
              </div>
            )
          })}
          <button type="button" className="pm-ajouter" onClick={() => {
            const { contenu: nouveau, position } = ajouterQuestion(contenu, { s, q: section.questions.length - 1 })
            onContenu(nouveau)
            onPosition(position)
          }}>
            <Icone nom="plus" taille={14} /> Ajouter une question{sections.length > 1 ? ' dans cette partie' : ''}
          </button>
        </Fragment>
      ))}
    </article>
  )
}
