import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import { useToast } from '../../components/toastContext'
import Icone from '../../components/Icone'
import { FenetreFacture } from './FenetreFacture'
import { FenetreNouvelleFacture } from './FenetreNouvelleFacture'
import {
  actionFacture, CARTES, contenuCartes, detailClient, facturationSession, facturesFiltrees, initiales, montantLigne,
  statutFacture,
} from './serviceFacturationSession'
import './facturation.css'

const ICONES = { 'a-facturer': 'docplus', 'en-attente': 'clock', encaisse: 'check' }

// Une carte cliquable : un clic filtre la liste, un second clic enlève le filtre (aria-pressed)
function Carte({ carte, contenu, active, onClic }) {
  return (
    <button type="button" className={`card fa-carte fa-carte-${carte.cle}${active ? ' on' : ''}`} aria-pressed={active}
            onClick={onClic}>
      <span className="fa-carte-ic" aria-hidden="true"><Icone nom={ICONES[carte.cle]} taille={20} /></span>
      <span className="fa-carte-texte">
        <span className="fa-carte-titre">{carte.titre} <span className="fa-unite">{contenu.unite}</span></span>
        <span className="fa-carte-montant">{contenu.montant}</span>
        {contenu.retard && <span className="fa-carte-retard">{contenu.retard}</span>}
        {contenu.detail && <span className="fa-carte-detail">{contenu.detail}</span>}
      </span>
    </button>
  )
}

// Une facture : client (initiales, nom, salariés), montant, statut, bouton d'action et « ⋯ » (sauf payée)
function LigneFacture({ facture: f, affichage, actions }) {
  const statut = statutFacture(f)
  const action = actionFacture(f)
  const agir = { ouvrir: actions.onOuvrir, encaisser: actions.onEncaisser, relancer: actions.onRelancer }[action.action]
  return (
    <tr className="fa-ligne">
      <td>
        <div className="fa-client">
          <span className="fa-initiales" aria-hidden="true">{initiales(f.client_nom)}</span>
          <span><b>{f.client_nom}</b><small>{detailClient(f)}</small></span>
        </div>
      </td>
      <td className="fa-montant">{montantLigne(f, affichage)}</td>
      <td className={`fa-statut fa-statut-${f.etat.toLowerCase()}`}>
        <b>{statut.libelle}</b>
        <small>{statut.precision}{statut.relance && ` · ${statut.relance}`}</small>
      </td>
      <td className="fa-actions">
        <button type="button" className={`btn fa-action fa-action-${action.ton}`} aria-label={action.label}
                onClick={() => agir?.(f)}>{action.texte}</button>
        {f.etat !== 'PAYEE' && (
          <button type="button" className="btn btn-line fa-plus" aria-label={`Autres actions pour la facture de ${f.client_nom}`}
                  onClick={() => actions.onAutresActions?.(f)}>⋯</button>
        )}
      </td>
    </tr>
  )
}

// SCRUM-287 : onglet « Facturation » de la fiche session : 3 cartes (À facturer, En attente de paiement, Encaissé) qui
// filtrent la liste des factures, puis la liste. Les actions (autres actions SCRUM-290 à 293, encaisser et relancer
// SCRUM-292) sont des callbacks branchés par ces US. SCRUM-288 : « + Créer une facture » ouvre la fenêtre « Nouvelle
// facture » ; après la création, l'onglet est relu et un toast s'affiche. SCRUM-289 : « Créée » et « ✓ Payée » ouvrent
// la fenêtre de la facture (aperçu, « Télécharger »).
export function OngletFacturation({ session, onEncaisser, onRelancer, onAutresActions }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [filtre, setFiltre] = useState(null)
  const [creation, setCreation] = useState(false)
  const [ouverte, setOuverte] = useState(null) // SCRUM-289 : facture affichée dans sa fenêtre
  const [version, setVersion] = useState(0)
  const toast = useToast()

  useEffect(() => {
    let actif = true
    facturationSession(session.id)
      .then((d) => { if (actif) setDonnees(d) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [session.id, version])

  const creee = (_facture, client) => {
    setCreation(false)
    setVersion((v) => v + 1)
    toast(`Facture créée pour ${client}`)
  }

  if (erreur) return <ErreurChargement erreur={erreur} />
  if (donnees === null) return <p className="chargement">Chargement de la facturation…</p>

  const cartes = contenuCartes(donnees)
  const factures = facturesFiltrees(donnees.factures, filtre)
  const creer = donnees.a_facturer.nombre_apprenants > 0 && !donnees.session_annulee
  const titreFiltre = CARTES.find((c) => c.cle === filtre)?.titre
  const actions = { onOuvrir: setOuverte, onEncaisser, onRelancer, onAutresActions }
  return (
    <section className="fa-onglet" aria-labelledby="fa-titre">
      <div className="fa-tete">
        <h2 id="fa-titre">Facturation</h2>
        {creer && (
          <button type="button" className="btn btn-primary" onClick={() => setCreation(true)}>
            <Icone nom="plus" taille={16} /> Créer une facture
          </button>
        )}
      </div>
      <div className="fa-cartes">
        {CARTES.map((c) => (
          <Carte key={c.cle} carte={c} contenu={cartes[c.cle]} active={filtre === c.cle}
                 onClic={() => setFiltre(filtre === c.cle ? null : c.cle)} />
        ))}
      </div>
      <div className="card fa-liste">
        {titreFiltre && (
          <p className="fa-filtre">{titreFiltre} · <button type="button" className="fa-tout" onClick={() => setFiltre(null)}>tout afficher</button></p>
        )}
        {factures.length === 0 ? (
          <p className="fa-aucune">Aucune facture pour le moment · cliquez sur « Créer une facture »</p>
        ) : (
          <table className="fa-table">
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col" className="fa-montant">Montant {donnees.affichage_montants === 'HT' ? 'HT' : 'TTC'}</th>
                <th scope="col">Statut</th>
                <th scope="col" className="fa-actions">Action</th>
              </tr>
            </thead>
            <tbody>
              {factures.map((f) => <LigneFacture key={f.id} facture={f} affichage={donnees.affichage_montants} actions={actions} />)}
            </tbody>
          </table>
        )}
      </div>
      {creation && <FenetreNouvelleFacture sessionId={session.id} onFermer={() => setCreation(false)} onCreee={creee} />}
      {ouverte && <FenetreFacture facture={ouverte} onFermer={() => setOuverte(null)} />}
    </section>
  )
}
