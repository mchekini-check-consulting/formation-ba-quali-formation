// SCRUM-287 : onglet « Facturation » de la fiche session : appel au backend et règles d'affichage (montants, statuts,
// boutons, filtre des cartes). Montants reçus en texte (« 1050.00 »).
import { appel, dateFr } from '../serviceApi'

// GET /sessions/<id>/facturation/ -> { affichage_montants, exonere_tva, session_annulee, a_facturer, en_attente,
// encaisse, factures }
export const facturationSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/facturation/`)

// « 1050.00 » -> « 1 050,00 € » (espaces ordinaires entre les milliers)
const FORMAT_EUROS = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const euros = (montant) => `${FORMAT_EUROS.format(Number(montant || 0)).replaceAll(/\s/g, ' ')} €`

// Cartes : clé du filtre, titre, et états de facture qu'elles gardent dans la liste
export const CARTES = [
  { cle: 'a-facturer', titre: 'À facturer', etats: ['CREEE'] },
  { cle: 'en-attente', titre: 'En attente de paiement', etats: ['ENVOYEE', 'EN_RETARD', 'PAYEE_PARTIE'] },
  { cle: 'encaisse', titre: 'Encaissé', etats: ['PAYEE'] },
]

export function facturesFiltrees(factures, filtre) {
  const carte = CARTES.find((c) => c.cle === filtre)
  return carte ? factures.filter((f) => carte.etats.includes(f.etat)) : factures
}

// Contenu des 3 cartes ; « À facturer » dans l'unité choisie (Paramètres › Facturation), les autres toujours en TTC
export function contenuCartes(d) {
  const ht = d.affichage_montants === 'HT'
  const nombre = d.a_facturer.nombre_apprenants
  const retard = Number(d.en_attente.montant_retard_ttc)
  return {
    'a-facturer': { unite: ht ? 'HT' : 'TTC', montant: euros(ht ? d.a_facturer.montant_ht : d.a_facturer.montant_ttc),
      detail: nombre > 0 ? `${nombre} apprenant${nombre > 1 ? 's' : ''}` : null },
    'en-attente': { unite: 'TTC', montant: euros(d.en_attente.montant_ttc),
      retard: retard > 0 ? `dont ${euros(retard)} en retard` : null },
    encaisse: { unite: 'TTC', montant: euros(d.encaisse.montant_ttc),
      detail: d.encaisse.pourcentage === null ? '—' : `${d.encaisse.pourcentage} % du montant facturé` },
  }
}

// Sous le nom du client : les salariés, ou le type de particulier
const PARTICULIERS = { PARTICULIER: 'Particulier', FRANCE_TRAVAIL: 'Particulier · France Travail', CPF: 'Particulier · CPF' }
export const detailClient = (f) => PARTICULIERS[f.type_client] || f.salaries.join(', ')

// « Atelier Durand SARL » -> « AD »
export function initiales(nom) {
  const mots = nom.replaceAll(/\b(SARL|SAS|SASU|EURL)\b/g, '').trim().split(/\s+/).filter(Boolean)
  return mots.slice(0, 2).map((m) => m[0]).join('').toUpperCase()
}

// Montant de la ligne : HT ou TTC selon le paramètre ; le reste à payer pour une facture payée en partie
export function montantLigne(f, affichage) {
  if (f.etat === 'PAYEE_PARTIE') return euros(f.reste_ttc)
  return euros(affichage === 'HT' ? f.montant_ht : f.montant_ttc)
}

// Statut : libellé et précision (date ou reste), puis « relancée le … » s'il y a eu une relance
export function statutFacture(f) {
  const statuts = {
    CREEE: ['Créée', 'pas encore envoyée'],
    ENVOYEE: ['Envoyée', `échéance ${dateFr(f.date_echeance)}`],
    EN_RETARD: ['En retard', `échue le ${dateFr(f.date_echeance)}`],
    PAYEE_PARTIE: ['Payée en partie', `reste ${euros(f.reste_ttc)}`],
    PAYEE: ['Payée', `le ${dateFr(f.date_dernier_paiement)}`],
  }
  const [libelle, precision] = statuts[f.etat]
  return { libelle, precision, relance: f.date_relance ? `relancée le ${dateFr(f.date_relance)}` : null }
}

// Bouton d'action de la ligne : texte, couleur, action (branchée par SCRUM-289 et SCRUM-292) et nom accessible
export function actionFacture(f) {
  const client = f.client_nom
  if (f.etat === 'CREEE') return { texte: 'Créée', ton: 'ardoise', action: 'ouvrir', label: `Créée : ouvrir la facture de ${client}` }
  if (f.etat === 'EN_RETARD') return { texte: '🔔 Relancer', ton: 'rouge', action: 'relancer', label: `Relancer la facture de ${client}` }
  if (f.etat === 'PAYEE') return { texte: '✓ Payée', ton: 'vert', action: 'ouvrir', label: `Payée : ouvrir la facture de ${client}` }
  return { texte: '€ Encaisser', ton: 'petrole', action: 'encaisser', label: `Encaisser la facture de ${client}` }
}
