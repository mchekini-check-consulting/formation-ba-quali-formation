import { useCallback, useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { telechargerWord } from '../modeles/serviceApi'
import { CATEGORIES, etatDestinataire, etatQuestionnaire, libelleElements, TYPES_DESTINATAIRE } from './regleEnvoi'
import { adresseDocumentRecu, dateFr, destinatairesEnvoi, lireDocumentRecu } from './serviceApi'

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

function LigneDestinataire({ destinataire: d, envoi, onOuvrir }) {
  return (
    <li className="fdd-ligne">
      <div className="fdd-qui">
        <b>{d.nom}</b>
        <span className="fdd-type">{TYPES_DESTINATAIRE[d.categorie]}</span>
      </div>
      {d.interlocuteur && <p className="fdd-detail">Interlocuteur : {d.interlocuteur}</p>}
      <p className={`fdd-etat fdd-${d.etat.toLowerCase()}`}>
        {etatDestinataire(d, envoi)}{d.etat === 'ENVOYE' && d.email && <span className="fdd-email"> · {d.email}</span>}
      </p>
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
            <li key={q.nom}>{q.nom} : <span className={q.repondu ? 'fdd-repondu' : 'fdd-attente'}>{etatQuestionnaire(q)}</span></li>
          ))}
        </ul>
      )}
    </li>
  )
}

// SCRUM-174 : fenêtre « Destinataires » d'un envoi, ouverte par un clic sur un groupe de la frise (« Apprenants (3) ») :
// les destinataires de ce groupe tels qu'enregistrés avec l'envoi (décision BA : un groupe à la fois), avec leur type
// et, pour une entreprise, l'interlocuteur qui a reçu l'e-mail. Avant l'envoi : « Programmé le … » ; après : date,
// heure, adresse utilisée, documents exacts reçus (ouverts dans la fenêtre) et état de chaque questionnaire (« Répondu
// le … » sans lien tant que la SCRUM-172 n'existe pas, décision BA). Envoi « Non envoyé » : « Échec » et sa raison.
// Lecture seule.
export function FenetreDestinataires({ sessionId, envoi, categorie, onFermer }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [ouvert, setOuvert] = useState(null) // { destinataire, document }

  useEffect(() => {
    let actif = true
    destinatairesEnvoi(sessionId, envoi.id).then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [sessionId, envoi.id])
  const retour = useCallback(() => setOuvert(null), [])

  const groupe = CATEGORIES.find((c) => c.valeur === categorie)?.libelle || 'Destinataires'
  let contenu
  if (erreur) contenu = <ErreurChargement erreur={erreur} />
  else if (!donnees) contenu = <p className="chargement">Chargement des destinataires…</p>
  else if (ouvert) {
    contenu = <DocumentRecu sessionId={sessionId} envoi={donnees.envoi} destinataire={ouvert.destinataire} document={ouvert.document} onRetour={retour} />
  } else {
    contenu = (
      <ul className="fdd-liste" aria-label={groupe}>
        {donnees.destinataires.filter((d) => d.categorie === categorie).map((d) => (
          <LigneDestinataire key={d.id} destinataire={d} envoi={donnees.envoi} onOuvrir={(destinataire, document) => setOuvert({ destinataire, document })} />
        ))}
      </ul>
    )
  }
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre fd-fenetre fdd-fenetre" aria-modal="true" aria-labelledby="fdd-titre">
        <header className="mod-fenetre-tete">
          <div>
            <h2 id="fdd-titre">Destinataires</h2>
            <p className="sub">{groupe} · {libelleElements(envoi.elements)} · {dateFr(envoi.date)} à {envoi.heure}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </header>
        <div className="mod-fenetre-doc">{contenu}</div>
      </dialog>
    </Modal>
  )
}
