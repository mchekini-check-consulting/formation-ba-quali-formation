import { useCallback, useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { telechargerWord } from '../modeles/serviceApi'
import { classePalier } from '../reponses/reglesReponse'
import { ReponseEnLecture } from './ReponseEnLecture'
import { etatQuiz } from './regleQuiz'
import {
  CATEGORIES, enteteDestinataires, etatDestinataire, etatQuestionnaire, libelleEchecs, TYPES_DESTINATAIRE,
} from './regleEnvoi'
import {
  adresseDocumentRecu, corrigerAdresse, destinatairesEnvoi, envoyerRappel, lireDocumentRecu, renvoyerEnvoi,
} from './serviceApi'

const affichable = (type) => type.startsWith('application/pdf') || type.startsWith('image/')

function apercu({ erreur, adresse, type, document, destinataire }) {
  if (erreur) return <ErreurChargement erreur={erreur} />
  if (!adresse) return <p className="chargement">Chargement du document…</p>
  if (type.startsWith('image/')) return <img className="fd-image" alt={document.nom} src={adresse} />
  return <iframe className="fd-fichier" title={`${document.nom} reçu par ${destinataire.nom}`} src={adresse} />
}

// Fichier exact reçu, affiché dans la fenêtre : PDF ou image ; un Word importé est téléchargé tel quel
function DocumentRecu({ sessionId, envoi, destinataire, document, onRetour }) {
  const [adresse, setAdresse] = useState(null)
  const [type, setType] = useState('')
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    let actif = true
    let url = null
    const afficher = (blob) => {
      url = URL.createObjectURL(blob)
      setType(blob.type)
      setAdresse(url)
    }
    const telecharger = async () => {
      await telechargerWord(adresseDocumentRecu(sessionId, envoi.id, destinataire.id, document.numero), document.nom,
        'Le document n’a pas pu être téléchargé. Réessayez.')
      if (actif) onRetour()
    }
    lireDocumentRecu(sessionId, envoi.id, destinataire.id, document.numero)
      .then((blob) => {
        if (!actif) return undefined
        return affichable(blob.type) ? afficher(blob) : telecharger()
      })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false; if (url) URL.revokeObjectURL(url) }
  }, [sessionId, envoi.id, destinataire.id, document, onRetour])

  const contenu = apercu({ erreur, adresse, type, document, destinataire })
  return (
    <>
      <button type="button" className="fdd-retour" onClick={onRetour}>← Retour aux destinataires</button>
      <p className="fdd-recu">{document.nom} · reçu par {destinataire.nom}</p>
      {contenu}
    </>
  )
}

// SCRUM-174 / SCRUM-172 : réponse à un questionnaire, dans la fenêtre, en lecture seule
function ReponseRecue({ sessionId, destinataire, questionnaire, onRetour }) {
  return (
    <>
      <button type="button" className="fdd-retour" onClick={onRetour}>← Retour aux destinataires</button>
      <p className="fdd-recu">{questionnaire.nom} · {destinataire.nom} · {questionnaire.quiz ? etatQuiz(questionnaire) : etatQuestionnaire(questionnaire)} · lecture seule</p>
      <ReponseEnLecture sessionId={sessionId} reponse={questionnaire.reponse} />
    </>
  )
}

// SCRUM-208 « Corriger l'adresse » : la nouvelle adresse est enregistrée sur la fiche, « Renvoyer » l'utilisera
function CorrectionAdresse({ sessionId, envoiId, destinataire, onCorrigee }) {
  const [ouverte, setOuverte] = useState(false)
  const [email, setEmail] = useState(destinataire.email)
  const [erreur, setErreur] = useState('')
  if (!ouverte) {
    return <button type="button" className="fe-envoyer" onClick={() => setOuverte(true)}>Corriger l’adresse</button>
  }
  const enregistrer = async (ev) => {
    ev.preventDefault()
    try {
      await corrigerAdresse(sessionId, envoiId, destinataire.id, email)
      setOuverte(false)
      onCorrigee()
    } catch (e) {
      setErreur(e.message)
    }
  }
  return (
    <form className="fdd-corriger" onSubmit={enregistrer}>
      <input type="email" aria-label={`Nouvelle adresse e-mail de ${destinataire.nom}`} value={email} onChange={(ev) => setEmail(ev.target.value)} />
      <button type="submit" className="fe-envoyer">Enregistrer</button>
      <button type="button" className="fdd-retour" onClick={() => { setOuverte(false); setErreur('') }}>Annuler</button>
      {erreur && <p className="fdd-erreur" role="alert">{erreur}</p>}
    </form>
  )
}

// « Répondu le … » ouvre la réponse ; « En attente » n'est pas cliquable. SCRUM-278 : quiz : « Passé le … · 14 / 20 ·
// 70 % » et la pastille du palier ; un clic ouvre la copie corrigée
function EtatQuestionnaire({ destinataire, questionnaire: q, onOuvrir }) {
  const texte = q.quiz ? etatQuiz(q) : etatQuestionnaire(q)
  const palier = q.resultat?.palier_libelle
    ? <> <span className={classePalier(q.resultat.palier)}>{q.resultat.palier_libelle}</span></> : null
  if (q.repondu && q.reponse) {
    return <><button type="button" className="fe-document fdd-repondu" onClick={() => onOuvrir(destinataire, { questionnaire: q })}>{texte}</button>{palier}</>
  }
  return <span className={q.repondu ? 'fdd-repondu' : 'fdd-attente'}>{texte}</span>
}

function Recu({ destinataire: d, onOuvrir }) {
  return (
    <>
      {d.documents.length > 0 && (
        <ul className="fdd-documents" aria-label={`Documents reçus par ${d.nom}`}>
          {d.documents.map((doc) => (
            <li key={doc.numero}>
              <button type="button" className="fe-document" onClick={() => onOuvrir(d, doc)}>{doc.nom}</button>
              {doc.importe && <span className="fdd-detail"> (envoyé tel quel)</span>}
            </li>
          ))}
        </ul>
      )}
      {d.questionnaires.length > 0 && (
        <ul className="fdd-documents" aria-label={`Questionnaires de ${d.nom}`}>
          {d.questionnaires.map((q) => (
            <li key={q.nom}>{q.nom} : <EtatQuestionnaire destinataire={d} questionnaire={q} onOuvrir={onOuvrir} /></li>
          ))}
        </ul>
      )}
    </>
  )
}

// SCRUM-199 : destinataire ajouté en cours de route à un envoi créé à la main déjà parti : « Envoyer » le lui envoie ;
// le rappel « À envoyer vous-même » disparaît
function EnvoiRappel({ destinataire, onEnvoyer }) {
  const [enCours, setEnCours] = useState(false)
  const envoyer = async () => {
    setEnCours(true)
    await onEnvoyer(destinataire)
    setEnCours(false)
  }
  return (
    <button type="button" className="fe-envoyer fdd-envoyer" disabled={enCours} onClick={envoyer}
            aria-label={`Envoyer à ${destinataire.nom}`}>
      {enCours ? 'Envoi…' : 'Envoyer'}
    </button>
  )
}

function LigneDestinataire({ destinataire: d, envoi, sessionId, onOuvrir, onCorrigee, onEnvoyer, lectureSeule }) {
  // SCRUM-208 : échec d'un destinataire d'un envoi parti : son adresse et « Corriger l'adresse » (SCRUM-32 : pas pour
  // une session annulée)
  const echecIndividuel = d.etat === 'ECHEC' && envoi.statut === 'ENVOYE' && !lectureSeule
  return (
    <li className="fdd-ligne">
      <div className="fdd-qui">
        <b>{d.nom}</b>
        <span className="fdd-type">{TYPES_DESTINATAIRE[d.categorie]}</span>
      </div>
      {d.interlocuteur && <p className="fdd-detail">Interlocuteur : {d.interlocuteur}</p>}
      <p className={`fdd-etat fdd-${d.etat.toLowerCase()}`}>
        {etatDestinataire(d, envoi)}{d.etat !== 'PROGRAMME' && d.email && <span className="fdd-email"> · {d.email}</span>}
      </p>
      {d.etat === 'A_ENVOYER' && !lectureSeule && <EnvoiRappel destinataire={d} onEnvoyer={onEnvoyer} />}
      {echecIndividuel && <CorrectionAdresse key={d.email} sessionId={sessionId} envoiId={envoi.id} destinataire={d} onCorrigee={onCorrigee} />}
      <Recu destinataire={d} onOuvrir={onOuvrir} />
    </li>
  )
}

// SCRUM-208 : bandeau « 1 échec d'envoi » et « Renvoyer » (uniquement aux destinataires en échec). SCRUM-32 : sans
// `onRenvoyer` (session annulée), le bandeau reste, sans bouton
function Renvoi({ echecs, onRenvoyer }) {
  const [enCours, setEnCours] = useState(false)
  const renvoyer = async () => {
    setEnCours(true)
    await onRenvoyer()
    setEnCours(false)
  }
  return (
    <div className="fdd-renvoi">
      <span>{libelleEchecs(echecs)} d’envoi</span>
      {onRenvoyer && (
        <button type="button" className="fe-envoyer" disabled={enCours} onClick={renvoyer}>{enCours ? 'Renvoi…' : 'Renvoyer'}</button>
      )}
    </div>
  )
}

const enEchecDAbord = (liste) => [...liste].sort((a, b) => Number(b.etat === 'ECHEC') - Number(a.etat === 'ECHEC'))

// Destinataires affichés (un groupe, ou tous avec les échecs d'abord) et nombre d'échecs à renvoyer (envoi parti)
function aAfficher({ envoi, destinataires }, categorie) {
  const echecs = envoi.statut === 'ENVOYE' ? destinataires.filter((d) => d.etat === 'ECHEC').length : 0
  const liste = categorie ? destinataires.filter((d) => d.categorie === categorie) : enEchecDAbord(destinataires)
  return { echecs, liste }
}

const messageRenvoi = ({ echecs }) =>
  (echecs > 0 ? `Renvoyé : ${libelleEchecs(echecs)} restant.` : 'Renvoyé : tous les destinataires ont reçu l’e-mail.')

// SCRUM-174 : fenêtre « Destinataires » d'un envoi, ouverte par un clic sur un groupe de la frise (« Apprenants (3) ») :
// les destinataires de ce groupe tels qu'enregistrés avec l'envoi (décision BA : un groupe à la fois), avec leur type
// et, pour une entreprise, l'interlocuteur qui a reçu l'e-mail. Avant l'envoi : « Programmé le … » ; après : date,
// heure, adresse utilisée, documents exacts reçus (ouverts dans la fenêtre) et état de chaque questionnaire (« Répondu
// le … » ouvre la réponse en lecture seule ; « En attente » sans lien). Envoi « Non envoyé » : « Échec » et sa raison.
// SCRUM-208 : ouverte par la pastille « Envoyé · 1 échec » (`categorie` null) : tous les destinataires, ceux en échec
// d'abord avec leur adresse et le motif, « Corriger l'adresse » et « Renvoyer » ; `onModifie(envoi)` met la frise à jour.
// SCRUM-32 : `lectureSeule` (session annulée) : destinataires et échecs consultables, sans « Renvoyer », « Corriger
// l'adresse » ni « Envoyer ».
export function FenetreDestinataires({ sessionId, envoi, categorie, onFermer, onModifie = () => {}, lectureSeule = false }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [ouvert, setOuvert] = useState(null) // { destinataire, document } ; document = { questionnaire } pour une réponse
  const [message, setMessage] = useState(null) // { texte, erreur }

  const charger = useCallback(() => destinatairesEnvoi(sessionId, envoi.id).then(setDonnees).catch(setErreur), [sessionId, envoi.id])
  useEffect(() => {
    let actif = true
    destinatairesEnvoi(sessionId, envoi.id).then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [sessionId, envoi.id])
  const retour = useCallback(() => setOuvert(null), [])

  const renvoyer = async () => {
    try {
      const renvoye = await renvoyerEnvoi(sessionId, envoi.id)
      onModifie(renvoye)
      setMessage({ texte: messageRenvoi(renvoye) })
    } catch (e) {
      setMessage({ texte: e.message, erreur: true })
    }
    await charger()
  }
  const envoyerA = async (destinataire) => {
    try {
      onModifie(await envoyerRappel(sessionId, envoi.id, destinataire.id))
      setMessage({ texte: `Envoyé à ${destinataire.nom}.` })
    } catch (e) {
      setMessage({ texte: e.message, erreur: true })
    }
    await charger()
  }
  const corrigee = () => {
    setMessage({ texte: 'Adresse enregistrée sur la fiche. Cliquez sur « Renvoyer ».' })
    void charger()
  }

  const groupe = CATEGORIES.find((c) => c.valeur === categorie)?.libelle || 'Tous les destinataires'
  let contenu
  if (erreur) contenu = <ErreurChargement erreur={erreur} />
  else if (!donnees) contenu = <p className="chargement">Chargement des destinataires…</p>
  else if (ouvert?.document.questionnaire) {
    contenu = <ReponseRecue sessionId={sessionId} destinataire={ouvert.destinataire} questionnaire={ouvert.document.questionnaire} onRetour={retour} />
  } else if (ouvert) {
    contenu = <DocumentRecu sessionId={sessionId} envoi={donnees.envoi} destinataire={ouvert.destinataire} document={ouvert.document} onRetour={retour} />
  } else {
    const { echecs, liste } = aAfficher(donnees, categorie)
    contenu = (
      <>
        {message && <p className={message.erreur ? 'fdd-erreur' : 'fdd-message'} role="status">{message.texte}</p>}
        {echecs > 0 && <Renvoi echecs={echecs} onRenvoyer={lectureSeule ? null : renvoyer} />}
        <ul className="fdd-liste" aria-label={groupe}>
          {liste.map((d) => (
            <LigneDestinataire key={d.id} destinataire={d} envoi={donnees.envoi} sessionId={sessionId} onCorrigee={corrigee}
                               onEnvoyer={envoyerA} lectureSeule={lectureSeule}
                               onOuvrir={(destinataire, document) => setOuvert({ destinataire, document })} />
          ))}
        </ul>
      </>
    )
  }
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre fd-fenetre fdd-fenetre" aria-modal="true" aria-labelledby="fdd-titre">
        <header className="mod-fenetre-tete">
          <div>
            <h2 id="fdd-titre">Destinataires</h2>
            <p className="sub">{enteteDestinataires(envoi, groupe)}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </header>
        <div className="mod-fenetre-doc">{contenu}</div>
      </dialog>
    </Modal>
  )
}
