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
        <label key={i} className="rq-option">
          <input type={multiple ? 'checkbox' : 'radio'} name={nom} checked={coche(i)} onChange={() => basculer(i)} />
          <span>{o}</span>
        </label>
      ))}
    </div>
  )
}

// Zone de réponse d'une question, selon son type (mêmes types que la Bibliothèque)
function Saisie({ question, id, valeur, onChange }) {
  const { type, options = [] } = question
  if (CHOIX_UNIQUE.has(type) || CHOIX_MULTIPLE.has(type)) {
    return <Choix nom={id} options={options} valeur={valeur} multiple={CHOIX_MULTIPLE.has(type)} onChange={onChange} />
  }
  const echelle = ECHELLES[type]
  if (echelle) {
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
  if (type === 'oui_non' || type === 'oui_non_precision') {
    const reponse = valeur?.reponse
    const changer = (modif) => onChange({ ...(valeur || {}), ...modif })
    return (
      <>
        <Choix nom={id} options={['Oui', 'Non']} valeur={reponse === 'OUI' ? 0 : reponse === 'NON' ? 1 : null}
               onChange={(i) => changer({ reponse: i === 0 ? 'OUI' : 'NON' })} />
        {type === 'oui_non_precision' && (
          <textarea className="rq-texte" rows={2} aria-label={options[0] || 'Précisez votre réponse'}
                    placeholder={options[0] || 'Précisez votre réponse'} value={valeur?.precision || ''}
                    onChange={(e) => changer({ precision: e.target.value })} />
        )}
      </>
    )
  }
  if (type === 'auto_evaluation_objectifs') {
    const niveaux = options.length === NIVEAUX_OBJECTIFS.length ? options : NIVEAUX_OBJECTIFS
    const lignes = question.objectifs || []
    const choisir = (ligne, niveau) => {
      const suite = lignes.map((_, i) => (valeur || [])[i] ?? null)
      suite[ligne] = niveau
      onChange(suite)
    }
    return (
      <table className="rq-grille">
        <thead><tr><th scope="col">Objectif</th>{niveaux.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>
        <tbody>
          {lignes.map((objectif, l) => (
            <tr key={l}>
              <th scope="row">{objectif}</th>
              {niveaux.map((n, i) => (
                <td key={n}>
                  <input type="radio" name={`${id}-${l}`} aria-label={`${objectif} : ${n}`}
                         checked={(valeur || [])[l] === i} onChange={() => choisir(l, i)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (type === 'texte_long' || type === 'texte_long_corrige') {
    return <textarea className="rq-texte" rows={4} aria-labelledby={`${id}-q`} value={valeur || ''} onChange={(e) => onChange(e.target.value)} />
  }
  return (
    <input className="rq-texte rq-court" type="text" inputMode={type === 'nombre' ? 'decimal' : undefined}
           aria-labelledby={`${id}-q`} value={valeur || ''} onChange={(e) => onChange(e.target.value)} />
  )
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
      if (err.code === 'QUESTIONS_OBLIGATOIRES') setManquantes(err.details.questions || [])
      if (err.code === 'DEJA_REPONDU') setDonnees((d) => ({ ...d, deja_repondu: true, message: err.message }))
      else if (err.code === 'LIEN_INVALIDE') setErreur(err)
      else setAlerte(err.message)
    } finally {
      setEnvoiEnCours(false)
    }
  }

  let contenu
  if (erreur) {
    contenu = <p className="rq-message rq-erreur" role="alert">{erreur.code === 'LIEN_INVALIDE' ? MESSAGE_LIEN_INVALIDE : erreur.message}</p>
  } else if (!donnees) {
    contenu = <p className="rq-message">Chargement du questionnaire…</p>
  } else if (merci) {
    contenu = <><Entete donnees={donnees} /><p className="rq-message rq-merci" role="status">{MESSAGE_MERCI}</p></>
  } else if (donnees.deja_repondu) {
    contenu = <><Entete donnees={donnees} /><p className="rq-message" role="status">{donnees.message}</p></>
  } else {
    // Numérotation continue des questions d'une partie à l'autre : numéro de la première question de chaque partie
    const debuts = sections.reduce((d, _, i) => [...d, i === 0 ? 1 : d[i - 1] + (sections[i - 1].questions || []).length], [])
    contenu = (
      <>
        <Entete donnees={donnees} />
        {donnees.questionnaire.introduction && <p className="rq-intro">{donnees.questionnaire.introduction}</p>}
        <form onSubmit={(e) => { void envoyer(e) }} noValidate>
          {sections.map((partie, s) => (
            <section key={s} className="rq-partie" aria-label={partie.titre || `Partie ${s + 1}`}>
              {partie.titre && <h2>{partie.titre}</h2>}
              {(partie.questions || []).map((question, q) => {
                const k = cle(s, q)
                const manque = manquantes.includes(k)
                return (
                  <fieldset key={k} id={`rq-${k}`} className={`rq-question${manque ? ' rq-manque' : ''}`}
                            aria-invalid={manque || undefined} aria-describedby={manque ? `rq-${k}-err` : undefined}>
                    <legend id={`rq-${k}-q`}>
                      {debuts[s] + q}. {question.texte}{question.obligatoire && <span className="rq-etoile" aria-label="obligatoire"> *</span>}
                    </legend>
                    <Saisie question={question} id={`rq-${k}`} valeur={reponses[k]} onChange={(v) => modifier(k, v)} />
                    {manque && <p className="rq-err" id={`rq-${k}-err`}>{MESSAGE_OBLIGATOIRE}</p>}
                  </fieldset>
                )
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

  return <main className="rq-page"><div className="rq-carte">{contenu}</div></main>
}

export default RepondreQuestionnaire
