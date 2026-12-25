import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import Icone from '../../components/Icone'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { dateFr } from '../serviceApi'
import {
  actionEnvoi, depotSeul, euros, lireFacture, PASTILLES, peutEtreRelancee, telechargerFacture, titreFacture,
} from './serviceFacturationSession'

// SCRUM-292 : « Paiements reçus » : une ligne par paiement, puis le reste à payer (orange) ou « Facture soldée » (vert)
function PaiementsRecus({ facture }) {
  if (!facture.paiements?.length) return null
  const solde = Number(facture.reste_ttc) === 0
  return (
    <section className="fa-paiements" aria-labelledby="fa-paiements-titre">
      <h3 id="fa-paiements-titre">Paiements reçus</h3>
      <ul>
        {facture.paiements.map((p) => (
          <li key={`${p.date}-${p.moyen}-${p.montant}-${p.reference}`}>
            <span>{dateFr(p.date)} · {p.moyen_libelle}{p.reference && <small> · {p.reference}</small>}</span><b>{euros(p.montant)}</b>
          </li>
        ))}
        <li className="fa-paiements-reste">
          <span>{solde ? 'Facture soldée' : 'Reste à payer'}</span>
          <b className={solde ? 'fa-solde' : 'fa-reste-du'}>{solde ? `✓ ${euros(facture.montant_ttc)}` : euros(facture.reste_ttc)}</b>
        </li>
      </ul>
    </section>
  )
}

// Pied selon l'état : Créée : modifier, supprimer (SCRUM-293) et envoyer ; envoyée, en retard ou payée en partie :
// relancer (échéance passée), annuler par un avoir (envoyée ou en retard, SCRUM-293) et enregistrer un paiement ; payée :
// télécharger seulement. SCRUM-291 : France Travail et CPF : « Déposer sur Chorus Pro » / « Déclarer la réalisation sur
// EDOF » à la place de l'e-mail, et pas de relance par e-mail
function Pied({ facture, enCours, onTelecharger, actions }) {
  const { onEnvoyer, onEncaisser, onRelancer, onModifier, onSupprimer, onAvoir, onDeposer } = actions
  const ouverte = ['ENVOYEE', 'EN_RETARD', 'PAYEE_PARTIE'].includes(facture.etat)
  const [cle, texteEnvoi] = actionEnvoi(facture)
  const envoi = cle === 'deposer' ? onDeposer : onEnvoyer
  const envoyer = facture.etat === 'CREEE' && envoi
  const brouillon = facture.etat === 'CREEE'
  const avoir = ['ENVOYEE', 'EN_RETARD'].includes(facture.etat) && onAvoir
  return (
    <div className="foot fa-pied">
      <button type="button" className={`btn ${envoyer || (ouverte && onEncaisser) ? 'btn-line' : 'btn-primary'}`} disabled={enCours}
              onClick={onTelecharger}>
        <Icone nom="telecharger" taille={16} /> {enCours ? 'Téléchargement…' : 'Télécharger'}
      </button>
      {brouillon && onModifier && <button type="button" className="btn btn-line" onClick={() => onModifier(facture)}>Modifier</button>}
      {brouillon && onSupprimer && (
        <button type="button" className="btn btn-line fa-danger" onClick={() => onSupprimer(facture)}>Supprimer</button>
      )}
      {ouverte && onRelancer && peutEtreRelancee(facture) && !depotSeul(facture) && (
        <button type="button" className="btn btn-line" onClick={() => onRelancer(facture)}>🔔 Relancer</button>
      )}
      {avoir && <button type="button" className="btn btn-line fa-danger" onClick={() => onAvoir(facture)}>Annuler par un avoir</button>}
      <span className="fa-pied-espace" />
      {envoyer && <button type="button" className="btn btn-primary" onClick={() => envoi(facture)}>{texteEnvoi}</button>}
      {ouverte && onEncaisser && (
        <button type="button" className="btn btn-primary" onClick={() => onEncaisser(facture)}>Enregistrer un paiement</button>
      )}
    </div>
  )
}

// SCRUM-289 : fenêtre d'une facture : numéro (ou brouillon), pastille de l'état, aperçu du document et « Télécharger ».
// L'aperçu est le HTML du serveur, affiché dans une iframe isolée (sandbox : ni script ni accès à la page). Les autres
// boutons du pied (modifier, avoir) arrivent avec SCRUM-291 et 293. SCRUM-290 : « ✉ Envoyer par e-mail » pour une
// facture « Créée ». SCRUM-292 : « Paiements reçus », « Relancer » et « Enregistrer un paiement ».
export function FenetreFacture({ facture: resume, onFermer, onEnvoyer, onEncaisser, onRelancer, onModifier, onSupprimer, onAvoir, onDeposer }) {
  const [facture, setFacture] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [enCours, setEnCours] = useState(false)
  const toast = useToast()

  useEffect(() => {
    let actif = true
    lireFacture(resume.id)
      .then((f) => { if (actif) setFacture(f) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [resume.id])

  const affichee = facture || resume
  const [libelle, couleur] = PASTILLES[affichee.etat] || PASTILLES.CREEE

  async function telecharger() {
    setEnCours(true)
    try {
      await telechargerFacture(affichee)
    } catch (e) {
      toast(e.message)
    } finally {
      setEnCours(false)
    }
  }

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog fa-fenetre fa-fenetre-facture" aria-modal="true" aria-labelledby="fa-facture-titre">
        <div className="fa-facture-tete">
          <h2 id="fa-facture-titre">{titreFacture(affichee)}</h2>
          <span className={`fa-etat-facture fa-etat-facture-${couleur}`}>{libelle}</span>
          <button type="button" className="fa-fermer" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="fa-document-zone">
          {erreur && <ErreurChargement erreur={erreur} />}
          {!erreur && !facture && <p className="chargement">Chargement de la facture…</p>}
          {facture && <iframe className="fa-document" title={`Aperçu de la ${titreFacture(facture).toLowerCase()}`} sandbox="" srcDoc={facture.apercu_html} />}
        </div>
        {facture && <PaiementsRecus facture={facture} />}
        <Pied facture={affichee} enCours={enCours} onTelecharger={() => { void telecharger() }} actions={{ onEnvoyer, onEncaisser, onRelancer, onModifier, onSupprimer, onAvoir, onDeposer }} />
      </dialog>
    </Modal>
  )
}
