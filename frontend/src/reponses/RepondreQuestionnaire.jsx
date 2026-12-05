import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import './reponses.css'
import {
  CHOIX_MULTIPLE, CHOIX_UNIQUE, cle, dateFr, ECHELLES, NIVEAUX_OBJECTIFS, questionsManquantes, reponsesAEnvoyer,
} from './reglesReponse'
import {
  envoyerReponses, lireQuestionnaire, MESSAGE_LIEN_INVALIDE, MESSAGE_MERCI, MESSAGE_OBLIGATOIRE, MESSAGE_OBLIGATOIRES,
} from './serviceReponses'

// Un groupe de boutons radio ou de cases à cocher (une valeur par option)
function Choix({ nom, options, valeur, multiple, onChange }) {
  const coche = (i) => (multiple ? (valeur || []).includes(i) : valeur === i)
  const basculer = (i) => {
    if (!multiple) return onChange(i)
    const liste = valeur || []
    return onChange(liste.includes(i) ? liste.filter((v) => v !== i) : [...liste, i].sort((a, b) => a - b))
  }
  return (
    <div className="rq-options">
      {options.map((o, i) => (
        <label key={o} className="rq-option">
          <input type={multiple ? 'checkbox' : 'radio'} name={nom} checked={coche(i)} onChange={() => basculer(i)} />
          <span>{o}</span>
        </label>
      ))}
    </div>
  )
}

function Echelle({ id, echelle, valeur, onChange }) {
  const valeurs = Array.from({ length: echelle.a - echelle.de + 1 }, (_, i) => echelle.de + i)
  return (
    <div className="rq-echelle">
      <span className="rq-bout">{echelle.min}</span>
      {valeurs.map((v) => (
        <label key={v} className="rq-note">
          <input type="radio" name={id} checked={valeur === v} onChange={() => onChange(v)} /><span>{v}</span>
        </label>
      ))}
      <span className="rq-bout">{echelle.max}</span>
    </div>
  )
}

const OUI_NON = ['OUI', 'NON']

function OuiNon({ question, id, valeur, onChange }) {
  const changer = (modif) => onChange({ ...valeur, ...modif })
  const indice = OUI_NON.indexOf(valeur?.reponse)
  const aide = question.options?.[0] || 'Précisez votre réponse'
  return (
    <>
      <Choix nom={id} options={['Oui', 'Non']} valeur={indice === -1 ? null : indice}
             onChange={(i) => changer({ reponse: OUI_NON[i] })} />
      {question.type === 'oui_non_precision' && (
        <textarea className="rq-texte" rows={2} aria-label={aide} placeholder={aide} value={valeur?.precision || ''}
                  onChange={(e) => changer({ precision: e.target.value })} />
      )}
    </>
  )
}

function AutoEvaluation({ question, id, valeur, onChange }) {
  const options = question.options || []
  const niveaux = options.length === NIVEAUX_OBJECTIFS.length ? options : NIVEAUX_OBJECTIFS
  const lignes = question.objectifs || []
  const actuel = valeur || []
  const choisir = (ligne, niveau) => onChange(lignes.map((_, i) => (i === ligne ? niveau : actuel[i] ?? null)))
  return (
    <table className="rq-grille">
      <thead><tr><th scope="col">Objectif</th>{niveaux.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>
      <tbody>
        {lignes.map((objectif, l) => (
          <tr key={objectif}>
            <th scope="row">{objectif}</th>
            {niveaux.map((n, i) => (
              <td key={n}>
                <input type="radio" name={`${id}-${l}`} aria-label={`${objectif} : ${n}`}
                       checked={actuel[l] === i} onChange={() => choisir(l, i)} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Texte({ question, id, valeur, onChange }) {
  const changer = (e) => onChange(e.target.value)
  if (question.type === 'texte_long' || question.type === 'texte_long_corrige') {
    return <textarea className="rq-texte" rows={4} aria-labelledby={`${id}-q`} value={valeur || ''} onChange={changer} />
  }
  return (
    <input className="rq-texte rq-court" type="text" inputMode={question.type === 'nombre' ? 'decimal' : undefined}
           aria-labelledby={`${id}-q`} value={valeur || ''} onChange={changer} />
  )
}

// Zone de réponse d'une question, selon son type (mêmes types que la Bibliothèque)
function Saisie({ question, id, valeur, onChange }) {
  const { type } = question
  if (CHOIX_UNIQUE.has(type) || CHOIX_MULTIPLE.has(type)) {
    return <Choix nom={id} options={question.options || []} valeur={valeur} multiple={CHOIX_MULTIPLE.has(type)} onChange={onChange} />
  }
  if (ECHELLES[type]) return <Echelle id={id} echelle={ECHELLES[type]} valeur={valeur} onChange={onChange} />
  if (type === 'oui_non' || type === 'oui_non_precision') return <OuiNon question={question} id={id} valeur={valeur} onChange={onChange} />
  if (type === 'auto_evaluation_objectifs') return <AutoEvaluation question={question} id={id} valeur={valeur} onChange={onChange} />
  return <Texte question={question} id={id} valeur={valeur} onChange={onChange} />
}

function Entete({ donnees }) {
  return (
    <header className="rq-entete">
      <p className="rq-organisme">{donnees.organisme}</p>
      <h1>{donnees.nom}</h1>
      <p className="rq-formation">
        {donnees.formation} · du {dateFr(donnees.date_debut)} au {dateFr(donnees.date_fin)}
      </p>
    </header>
  )
}

function Question({ question, k, numero, valeur, manque, onChange }) {
  return (
    <fieldset id={`rq-${k}`} className={`rq-question${manque ? ' rq-manque' : ''}`}
              aria-invalid={manque || undefined} aria-describedby={manque ? `rq-${k}-err` : undefined}>
      <legend id={`rq-${k}-q`}>
        {numero}. {question.texte}{question.obligatoire && <span className="rq-etoile" aria-label="obligatoire"> *</span>}
      </legend>
      <Saisie question={question} id={`rq-${k}`} valeur={valeur} onChange={onChange} />
      {manque && <p className="rq-err" id={`rq-${k}-err`}>{MESSAGE_OBLIGATOIRE}</p>}
    </fieldset>
  )
}

// Numéro de la première question de chaque partie (numérotation continue d'une partie à l'autre)
const debutsDesParties = (sections) =>
  sections.reduce((d, _, i) => [...d, i === 0 ? 1 : d[i - 1] + (sections[i - 1].questions || []).length], [])

function FormulaireReponses({ questionnaire, reponses, manquantes, alerte, envoiEnCours, onModifier, onEnvoyer }) {
  const sections = questionnaire.sections || []
  const debuts = debutsDesParties(sections)
  return (
    <>
      {questionnaire.introduction && <p className="rq-intro">{questionnaire.introduction}</p>}
      <form onSubmit={onEnvoyer} noValidate>
        {sections.map((partie, s) => (
          <section key={cle(s, 'partie')} className="rq-partie" aria-label={partie.titre || `Partie ${s + 1}`}>
            {partie.titre && <h2>{partie.titre}</h2>}
            {(partie.questions || []).map((question, q) => {
              const k = cle(s, q)
              return <Question key={k} question={question} k={k} numero={debuts[s] + q} valeur={reponses[k]}
                               manque={manquantes.includes(k)} onChange={(v) => onModifier(k, v)} />
            })}
          </section>
        ))}
        {alerte && <p className="rq-alerte" role="alert">{alerte}</p>}
        <div className="rq-actions">
          <button type="submit" className="btn btn-primary" disabled={envoiEnCours}>
            {envoiEnCours ? 'Envoi en cours…' : 'Envoyer mes réponses'}
          </button>
        </div>
      </form>
    </>
  )
}

// SCRUM-172 : le questionnaire tel que le destinataire l'a vu (en-tête, questions figées à sa réponse) avec ses réponses,
// en lecture seule (onglet Questionnaires de la fiche session) : mêmes zones que la page de réponse, désactivées.
const rien = () => {}
export function QuestionnaireEnLecture({ donnees }) {
  const questionnaire = donnees.questionnaire || {}
  const sections = questionnaire.sections || []
  const debuts = debutsDesParties(sections)
  return (
    <div className="rq-lecture">
      <Entete donnees={donnees} />
      {questionnaire.introduction && <p className="rq-intro">{questionnaire.introduction}</p>}
      <fieldset disabled className="rq-lecture-zone" aria-label="Réponses (lecture seule)">
        {sections.map((partie, s) => (
          <section key={cle(s, 'partie')} className="rq-partie" aria-label={partie.titre || `Partie ${s + 1}`}>
            {partie.titre && <h2>{partie.titre}</h2>}
            {(partie.questions || []).map((question, q) => {
              const k = cle(s, q)
              return <Question key={k} question={question} k={k} numero={debuts[s] + q} valeur={donnees.reponses?.[k]}
                               manque={false} onChange={rien} />
            })}
          </section>
        ))}
      </fieldset>
    </div>
  )
}

// Message affiché à la place des questions (lien invalide, chargement, merci, déjà répondu), ou null
function messageDeLaPage({ erreur, donnees, merci }) {
  if (erreur) {
    const texte = erreur.code === 'LIEN_INVALIDE' ? MESSAGE_LIEN_INVALIDE : erreur.message
    return <p className="rq-message rq-erreur" role="alert">{texte}</p>
  }
  if (!donnees) return <p className="rq-message">Chargement du questionnaire…</p>
  if (merci) return <p className="rq-message rq-merci" role="status">{MESSAGE_MERCI}</p>
  if (donnees.deja_repondu) return <p className="rq-message" role="status">{donnees.message}</p>
  return null
}

// SCRUM-204 : page publique (sans menu ni connexion) ouverte par le lien personnel reçu par e-mail. Organisme, titre,
// formation et dates, puis les questions ; « Envoyer mes réponses » : questions obligatoires vides signalées, rien n'est
// envoyé (critère 3) ; une seule réponse, non modifiable (critère 4) ; lien modifié ou inconnu (critère 5).
export function RepondreQuestionnaire() {
  const { lien } = useParams()
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [reponses, setReponses] = useState({})
  const [manquantes, setManquantes] = useState([])
  const [alerte, setAlerte] = useState('')
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const [merci, setMerci] = useState(false)

  useEffect(() => {
    let actif = true
    lireQuestionnaire(lien).then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [lien])

  const sections = donnees?.questionnaire?.sections || []

  function modifier(k, valeur) {
    setReponses((r) => ({ ...r, [k]: valeur }))
    setManquantes((m) => m.filter((x) => x !== k))
  }

  // Refus du serveur : questions à signaler, déjà répondu entre-temps, lien devenu invalide, autre erreur
  function traiterRefus(err) {
    if (err.code === 'QUESTIONS_OBLIGATOIRES') setManquantes(err.details.questions || [])
    if (err.code === 'DEJA_REPONDU') setDonnees((d) => ({ ...d, deja_repondu: true, message: err.message }))
    else if (err.code === 'LIEN_INVALIDE') setErreur(err)
    else setAlerte(err.message)
  }

  async function envoyer(e) {
    e.preventDefault()
    setAlerte('')
    const vides = questionsManquantes(sections, reponses)
    if (vides.length) {
      setManquantes(vides)
      setAlerte(MESSAGE_OBLIGATOIRES)
      document.getElementById(`rq-${vides[0]}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      return
    }
    setEnvoiEnCours(true)
    try {
      await envoyerReponses(lien, reponsesAEnvoyer(sections, reponses))
      setMerci(true)
    } catch (err) {
      traiterRefus(err)
    } finally {
      setEnvoiEnCours(false)
    }
  }

  const message = messageDeLaPage({ erreur, donnees, merci })
  return (
    <main className="rq-page">
      <div className="rq-carte">
        {donnees && !erreur && <Entete donnees={donnees} />}
        {message || (
          <FormulaireReponses questionnaire={donnees.questionnaire} reponses={reponses} manquantes={manquantes}
                              alerte={alerte} envoiEnCours={envoiEnCours} onModifier={modifier}
                              onEnvoyer={(e) => { void envoyer(e) }} />
        )}
      </div>
    </main>
  )
}

export default RepondreQuestionnaire
