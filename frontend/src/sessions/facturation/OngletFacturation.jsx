import { useEffect, useRef, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import { useToast } from '../../components/toastContext'
import { compteConnecte } from '../../compte/serviceCompte'
import Icone from '../../components/Icone'
import { FenetreAvoir } from './FenetreAvoir'
import { FenetreDepotPortail } from './FenetreDepotPortail'
import { FenetreEnvoiFacture } from './FenetreEnvoiFacture'
import { FenetreExportComptable } from './FenetreExportComptable'
import { FenetreFacture } from './FenetreFacture'
import { FenetreNouvelleFacture } from './FenetreNouvelleFacture'
import { FenetrePaiement } from './FenetrePaiement'
import {
  actionEnvoi, actionFacture, CARTES, contenuCartes, depotSeul, detailClient, euros, facturationSession, facturesFiltrees, initiales,
  messageCreation, messageDepot,
  montantLigne, relancerFacture, statutFacture, supprimerBrouillon,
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

// Entrées du menu « ⋯ » selon l'état ([action, libellé, danger]) : « Créée » : envoyer (SCRUM-290), modifier, supprimer
// (SCRUM-293) ; envoyée ou en retard : voir, (enregistrer un paiement,) annuler par un avoir (SCRUM-293) ; payée en
// partie : voir, enregistrer un paiement (pas d'avoir : un paiement a été reçu) ; payée : pas de menu
const VOIR = ['voir', 'Voir la facture']
const PAYER = ['encaisser', 'Enregistrer un paiement']
const AVOIR = ['avoir', 'Annuler par un avoir', true]
const MENUS = {
  CREEE: [['envoyer', '✉ Envoyer par e-mail'], ['modifier', 'Modifier'], ['supprimer', 'Supprimer le brouillon', true]],
  ENVOYEE: [VOIR, AVOIR],
  EN_RETARD: [VOIR, PAYER, AVOIR],
  PAYEE_PARTIE: [VOIR, PAYER],
}
// SCRUM-301 : une facture « Créée » adressée à l'OPCO se dépose aussi sur son portail (en tête du menu)
const DEPOSER = ['deposer', '⇪ Déposer sur le portail de l’OPCO']
// SCRUM-291 : France Travail et CPF : « Déposer sur Chorus Pro » / « Déclarer la réalisation sur EDOF » à la place de l'e-mail
function menuDe(f) {
  if (f.etat !== 'CREEE') return MENUS[f.etat]
  if (depotSeul(f)) return [actionEnvoi(f), ...MENUS.CREEE.slice(1)]
  return f.subrogation ? [DEPOSER, ...MENUS.CREEE] : MENUS.CREEE
}

// « ⋯ » : le menu de l'état de la facture ; sans menu, les actions viendront avec SCRUM-291 et 293 (callback)
function AutresActions({ facture: f, actions }) {
  const [ouvert, setOuvert] = useState(false)
  const zone = useRef(null)
  useEffect(() => {
    if (!ouvert) return undefined
    const dehors = (e) => { if (!zone.current?.contains(e.target)) setOuvert(false) }
    document.addEventListener('mousedown', dehors)
    return () => document.removeEventListener('mousedown', dehors)
  }, [ouvert])
  const menu = menuDe(f)
  const agir = { voir: actions.onOuvrir, envoyer: actions.onEnvoyer, encaisser: actions.onEncaisser, modifier: actions.onModifier,
    supprimer: actions.onSupprimer, avoir: actions.onAvoir, deposer: actions.onDeposer }
  const cliquer = () => (menu ? setOuvert((o) => !o) : actions.onAutresActions?.(f))
  return (
    <span className="fa-autres" ref={zone}>
      <button type="button" className="btn btn-line fa-plus" aria-label={`Autres actions pour la facture de ${f.client_nom}`}
              aria-haspopup={menu ? 'menu' : undefined} aria-expanded={menu ? ouvert : undefined} onClick={cliquer}>⋯</button>
      {ouvert && (
        <div className="fa-menu" role="menu" onKeyDown={(e) => { if (e.key === 'Escape') setOuvert(false) }}>
          {menu.map(([cle, texte, danger], i) => (
            <button key={cle} type="button" role="menuitem" className={danger ? 'fa-danger' : undefined} autoFocus={i === 0}
                    onClick={() => { setOuvert(false); agir[cle](f) }}>
              {texte}
            </button>
          ))}
        </div>
      )}
    </span>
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
        {f.etat !== 'PAYEE' && <AutresActions facture={f} actions={actions} />}
      </td>
    </tr>
  )
}

// SCRUM-287 : onglet « Facturation » de la fiche session : 3 cartes (À facturer, En attente de paiement, Encaissé) qui
// filtrent la liste des factures, puis la liste. Les autres actions (SCRUM-291 et 293) sont des callbacks branchés par
// ces US. SCRUM-288 : « + Créer une facture » ouvre la fenêtre « Nouvelle
// facture » ; après la création, l'onglet est relu et un toast s'affiche. SCRUM-289 : « Créée » et « ✓ Payée » ouvrent
// la fenêtre de la facture (aperçu, « Télécharger »). SCRUM-290 : bandeau tant que l'émargement n'est pas clôturé ;
// « ✉ Envoyer par e-mail » (menu ⋯ ou fenêtre de la facture) ; après l'envoi, l'onglet est relu et un toast s'affiche.
// SCRUM-292 : « € Encaisser » (et « Enregistrer un paiement ») ouvre la fenêtre de paiement ; « 🔔 Relancer » envoie le
// rappel tout de suite (sans confirmation) ; après chacun, l'onglet est relu et un toast s'affiche.
export function OngletFacturation({ session, onAutresActions }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [filtre, setFiltre] = useState(null)
  const [creation, setCreation] = useState(false)
  const [ouverte, setOuverte] = useState(null) // SCRUM-289 : facture affichée dans sa fenêtre
  const [envoi, setEnvoi] = useState(null) // SCRUM-290 : facture à envoyer par e-mail
  const [paiement, setPaiement] = useState(null) // SCRUM-292 : facture qui reçoit un paiement
  const [modification, setModification] = useState(null) // SCRUM-293 : brouillon à modifier
  const [annulation, setAnnulation] = useState(null) // SCRUM-293 : facture à annuler par un avoir
  const [depot, setDepot] = useState(null) // SCRUM-301 : facture à déposer sur le portail de l'OPCO
  const [exporter, setExporter] = useState(false) // SCRUM-302 : fenêtre « Exporter pour le comptable »
  const [gestionnaire, setGestionnaire] = useState(false) // SCRUM-302 : l'export est réservé au gestionnaire
  const [version, setVersion] = useState(0)
  const toast = useToast()

  useEffect(() => {
    let actif = true
    compteConnecte().then((c) => { if (actif) setGestionnaire(c?.role === 'GESTIONNAIRE') }).catch(() => {})
    return () => { actif = false }
  }, [])

  useEffect(() => {
    let actif = true
    facturationSession(session.id)
      .then((d) => { if (actif) setDonnees(d) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [session.id, version])

  const creee = (resultat, client) => {
    setCreation(false)
    setVersion((v) => v + 1)
    toast(messageCreation(resultat, client))
  }
  const deposee = (resultat) => {
    toast(messageDepot(depot, resultat.numero))
    setDepot(null)
    setVersion((v) => v + 1)
  }

  const envoyer = (facture) => { setOuverte(null); setEnvoi(facture) }
  const envoyee = (resultat) => {
    toast(`Facture ${resultat.numero} envoyée par e-mail à ${envoi.client_nom}`)
    setEnvoi(null)
    setVersion((v) => v + 1)
  }

  const encaisser = (facture) => { setOuverte(null); setPaiement(facture) }
  const encaisse = ({ montant, reste_ttc: reste, etat }) => {
    toast(`Paiement de ${euros(montant)} enregistré · ${etat === 'PAYEE' ? 'facture soldée' : `reste ${euros(reste)}`}`)
    setPaiement(null)
    setVersion((v) => v + 1)
  }
  // SCRUM-293 : brouillons et avoirs
  const modifier = (facture) => { setOuverte(null); setModification(facture) }
  const modifiee = () => { setModification(null); setVersion((v) => v + 1); toast('Facture modifiée') }
  const annuler = (facture) => { setOuverte(null); setAnnulation(facture) }
  const annulee = (avoir) => {
    toast(avoir.avoirs?.length > 1 ? 'Deux avoirs créés : les deux factures liées sont annulées'
      : `Avoir ${avoir.numero} créé : la facture ${avoir.facture} est annulée`)
    setAnnulation(null)
    setVersion((v) => v + 1)
  }
  async function supprimer(facture) {
    setOuverte(null)
    try {
      await supprimerBrouillon(facture.id)
      toast('Brouillon supprimé')
      setVersion((v) => v + 1)
    } catch (e) {
      toast(e.message)
    }
  }
  async function relancer(facture) {
    try {
      await relancerFacture(facture.id)
      toast(`Relance envoyée à ${facture.client_nom}`)
      setVersion((v) => v + 1)
    } catch (e) {
      toast(e.message)
    }
  }

  if (erreur) return <ErreurChargement erreur={erreur} />
  if (donnees === null) return <p className="chargement">Chargement de la facturation…</p>

  const cartes = contenuCartes(donnees)
  const factures = facturesFiltrees(donnees.factures, filtre)
  const creer = donnees.a_facturer.nombre_apprenants > 0 && !donnees.session_annulee
  const titreFiltre = CARTES.find((c) => c.cle === filtre)?.titre
  const actions = {
    onOuvrir: setOuverte, onEnvoyer: envoyer, onEncaisser: encaisser, onRelancer: relancer, onModifier: modifier,
    onSupprimer: (f) => { void supprimer(f) }, onAvoir: annuler, onDeposer: setDepot, onAutresActions,
  }
  return (
    <section className="fa-onglet" aria-labelledby="fa-titre">
      <div className="fa-tete">
        <h2 id="fa-titre">Facturation</h2>
        {gestionnaire && (
          <button type="button" className="btn btn-line fa-exporter" onClick={() => setExporter(true)}>Exporter</button>
        )}
        {creer && (
          <button type="button" className="btn btn-primary" onClick={() => setCreation(true)}>
            <Icone nom="plus" taille={16} /> Créer une facture
          </button>
        )}
      </div>
      {!donnees.emargement_cloture && donnees.factures.length > 0 && (
        <p className="fa-bandeau" role="status">
          ⚠ <span><b>L’émargement de la session n’est pas clôturé.</b> Vous pouvez créer les factures, mais pas les envoyer tant que
            les heures ne sont pas définitives.</span>
        </p>
      )}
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
      {ouverte && (
        <FenetreFacture facture={ouverte} onFermer={() => setOuverte(null)} onEnvoyer={envoyer} onEncaisser={encaisser}
                        onRelancer={(f) => { setOuverte(null); void relancer(f) }} onModifier={modifier}
                        onSupprimer={(f) => { void supprimer(f) }} onAvoir={annuler}
                        onDeposer={(f) => { setOuverte(null); setDepot(f) }} />
      )}
      {modification && (
        <FenetreNouvelleFacture sessionId={session.id} brouillon={modification} onFermer={() => setModification(null)} onCreee={modifiee} />
      )}
      {annulation && (
        <FenetreAvoir facture={annulation} sessionAnnulee={donnees.session_annulee} onFermer={() => setAnnulation(null)} onCree={annulee} />
      )}
      {paiement && <FenetrePaiement facture={paiement} onFermer={() => setPaiement(null)} onEnregistre={encaisse} />}
      {exporter && (
        <FenetreExportComptable session={{ id: session.id, nom: session.formation_intitule, date_debut: session.date_debut,
          date_fin: session.date_fin }} onFermer={() => setExporter(false)} />
      )}
      {depot && <FenetreDepotPortail facture={depot} sessionId={session.id} onFermer={() => setDepot(null)} onDeposee={deposee} />}
      {envoi && <FenetreEnvoiFacture facture={envoi} sessionId={session.id} onFermer={() => setEnvoi(null)} onEnvoyee={envoyee} />}
    </section>
  )
}
