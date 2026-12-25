// SCRUM-287 : onglet « Facturation » de la fiche session : appel au backend et règles d'affichage (montants, statuts,
// boutons, filtre des cartes). Montants reçus en texte (« 1050.00 »).
import { apiBase } from '../../api'
import { appel, dateFr, ErreurSession, MESSAGE_ERREUR_SERVEUR } from '../serviceApi'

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
  // SCRUM-292 : payée en partie : « Encaisser le reste »
  if (f.etat === 'PAYEE_PARTIE') return { texte: '€ Encaisser le reste', ton: 'petrole', action: 'encaisser', label: `Encaisser le reste de la facture de ${client}` }
  return { texte: '€ Encaisser', ton: 'petrole', action: 'encaisser', label: `Encaisser la facture de ${client}` }
}

// ---- SCRUM-288 : fenêtre « Nouvelle facture » ----

// GET /sessions/<id>/factures/preparation/ -> { session, delai_paiement, exonere_tva, opcos, clients }
// SCRUM-293 : `facture` : brouillon à modifier (ses valeurs dans `brouillon`)
export const preparationFacture = (id, facture = null) => appel(
  `/sessions/${encodeURIComponent(id)}/factures/preparation/${facture ? `?facture=${encodeURIComponent(facture)}` : ''}`)

// POST /sessions/<id>/factures/ -> la facture créée ; erreur : `champs` = { 'adresse': message, 'lignes.3.heures_realisees': … }
export async function creerFacture(id, corps) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/sessions/${encodeURIComponent(id)}/factures/`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || MESSAGE_ERREUR_SERVEUR, champs)
  }
  return json
}

export const DELAIS = [['30', '30 jours'], ['45', '45 jours'], ['RECEPTION', 'À réception']]

// « 1 050,00 » ou « 1050.5 » -> 1050.5 ; vide ou pas un nombre -> NaN
export const nombre = (texte) => (String(texte ?? '').trim() === '' ? Number.NaN : Number(String(texte).replace(',', '.').replaceAll(/\s/g, '')))

// Clé d'un client dans la liste (« ENTREPRISE-3 », « PARTICULIER-12 »)
export const cleClient = (c) => `${c.type}-${c.id}`

// « Atelier Durand SARL · 2 salariés à facturer » ; « Zoé Bernard · particulier »
export function libelleClient(c) {
  if (c.type !== 'ENTREPRISE') return `${c.nom} · particulier`
  const n = c.salaries.length
  return `${c.nom} · ${n} salarié${n > 1 ? 's' : ''} à facturer`
}

// « Facturer un salarié à titre personnel » : le salarié devient un client particulier
export const particulierDe = (s) => ({
  type: 'PARTICULIER', id: s.id, nom: s.nom, siren: '', financeur: '', numero_convention: s.numero_contrat, salaries: [s],
})

// Valeurs de départ de la fenêtre pour un client : dates, durée, prix et une ligne par salarié (cochée si elle peut l'être)
export function formulaireInitial(prep, client) {
  const prix = prep.session.prix_par_apprenant
  const salarie = client.salaries[0]
  return {
    debut: prep.session.date_debut, fin: prep.session.date_fin, duree: Number(prep.session.duree_prevue_heures), prix,
    convention: client.numero_convention, financeur: prep.opcos.includes(client.financeur) ? client.financeur : '',
    delai: prep.delai_paiement,
    adresse: { adresse: salarie.adresse || '', code_postal: salarie.code_postal || '', ville: salarie.ville || '' },
    lignes: client.salaries.map((s) => ({
      id: s.id, nom: s.nom, heures: Number(s.heures_realisees), dossier: s.numero_dossier_opco, montant: prix, modifie: false,
      coche: client.type !== 'ENTREPRISE' || !client.financeur || Boolean(s.numero_dossier_opco),
    })),
  }
}

// Une ligne ne peut être cochée sans n° de dossier quand le financeur est un OPCO
export const dossierManquant = (form, ligne) => Boolean(form.financeur) && !ligne.dossier.trim()

// Lignes qui partent sur la facture (toutes pour un particulier)
export const lignesFacturees = (form, entreprise) =>
  form.lignes.filter((l) => !entreprise || (l.coche && !dossierManquant(form, l)))

export function totalFacture(form, entreprise) {
  return lignesFacturees(form, entreprise).reduce((t, l) => t + (Number.isFinite(nombre(l.montant)) ? nombre(l.montant) : 0), 0)
}

// Heures non suivies : « 1,5 h » ; null si tout est suivi
export function heuresNonSuivies(duree, heures) {
  const manque = Math.round((duree - heures) * 100) / 100
  return manque > 0 ? `${String(manque).replace('.', ',')} h` : null
}

// Date d'échéance indicative : aujourd'hui + 30 ou 45 jours, ou aujourd'hui (« À réception »)
export function dateEcheance(delai, aujourdhui = new Date()) {
  const jour = new Date(aujourdhui)
  jour.setDate(jour.getDate() + (delai === 'RECEPTION' ? 0 : Number(delai)))
  return jour.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

// Contrôles avant l'envoi : adresse d'un particulier, au moins une ligne
export function erreursFormulaire(form, entreprise) {
  const erreurs = {}
  if (!entreprise && !(form.adresse.adresse.trim() && form.adresse.code_postal.trim() && form.adresse.ville.trim())) {
    erreurs.adresse = 'Indiquez l’adresse de l’apprenant : elle est obligatoire sur la facture.'
  }
  if (lignesFacturees(form, entreprise).length === 0) erreurs.lignes = 'Cochez au moins un salarié.'
  return erreurs
}

// Corps du POST /sessions/<id>/factures/
export function corpsFacture(client, form) {
  const entreprise = client.type === 'ENTREPRISE'
  return {
    client: { type: client.type, id: client.id }, date_debut: form.debut, date_fin: form.fin,
    duree_prevue_heures: String(form.duree), prix_unitaire_ht: String(form.prix), numero_convention: form.convention.trim(),
    financeur: entreprise ? form.financeur : '', delai_paiement: form.delai,
    adresse: entreprise ? null : form.adresse,
    lignes: lignesFacturees(form, entreprise).map((l) => ({
      apprenant: l.id, heures_realisees: String(l.heures), numero_dossier_opco: entreprise ? l.dossier.trim() : '',
      montant_ht: String(l.montant).replace(',', '.'),
    })),
  }
}

// ---- SCRUM-289 : fenêtre d'une facture ----

// GET /factures/<id>/ -> { id, numero, etat, statut, client_nom, montant_ht, montant_ttc, total_tva, lignes, apercu_html }
export const lireFacture = (id) => appel(`/factures/${encodeURIComponent(id)}/`)

// Pastille de l'en-tête : libellé et couleur selon l'état
export const PASTILLES = {
  CREEE: ['Créée', 'ardoise'], ENVOYEE: ['Envoyée', 'petrole'], EN_RETARD: ['En retard', 'rouge'],
  PAYEE_PARTIE: ['Payée en partie', 'petrole'], PAYEE: ['Payée', 'vert'],
}

export const titreFacture = (f) => (f.numero ? `Facture ${f.numero}` : 'Facture (brouillon)')
export const adressePdf = (id) => `${apiBase()}/factures/${encodeURIComponent(id)}/pdf/`

// « Télécharger » : le PDF, lu avec le cookie de connexion (jamais de lien public), enregistré sous « Facture … .pdf »
export async function telechargerFacture(f) {
  let reponse
  try {
    reponse = await fetch(adressePdf(f.id), { credentials: 'include' })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => null)
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || 'La facture n’a pas pu être téléchargée. Réessayez.')
  }
  const adresse = URL.createObjectURL(await reponse.blob())
  const lien = document.createElement('a')
  lien.href = adresse
  lien.download = `${f.numero ? `Facture ${f.numero}` : 'Facture brouillon'}.pdf`
  document.body.append(lien)
  lien.click()
  lien.remove()
  setTimeout(() => URL.revokeObjectURL(adresse), 1000)
}

// ---- SCRUM-290 : envoyer une facture par e-mail ----

// GET /factures/<id>/envoi/ -> { blocages, numero_prevu, a, objet, message, pieces_jointes }
export const preparerEnvoi = (id) => appel(`/factures/${encodeURIComponent(id)}/envoi/`)

// Messages de la fenêtre « Envoi impossible pour le moment », dans l'ordre des blocages
export const MESSAGES_BLOCAGE = {
  EMARGEMENT: 'L’émargement de la session n’est pas encore clôturé : les heures réalisées ne sont pas définitives. Clôturez l’émargement pour envoyer la facture.',
  PARAMETRES: 'Complétez les Paramètres de facturation (IBAN, BIC, RCS) pour envoyer cette facture. Ils se trouvent dans le menu Paramètres › Facturation.',
}

// POST /factures/<id>/envoyer/ -> { numero, date_echeance } ; erreur : message du serveur (502 : l'e-mail n'est pas
// parti), `champs` = { a: message } pour une adresse invalide
export async function envoyerFacture(id, corps) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/factures/${encodeURIComponent(id)}/envoyer/`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || MESSAGE_ERREUR_SERVEUR, champs)
  }
  return json
}

// Corps de l'envoi : certificats cochés (apprenants) et feuilles d'émargement (oui / non)
export function corpsEnvoi(prep, saisie, coches) {
  return {
    a: saisie.a.trim(), objet: saisie.objet, message: saisie.message, numero_prevu: prep.numero_prevu,
    certificats: prep.pieces_jointes.filter((p) => p.type === 'CERTIFICAT' && coches[clePiece(p)]).map((p) => p.apprenant),
    feuilles: prep.pieces_jointes.some((p) => p.type === 'FEUILLES' && coches[clePiece(p)]),
  }
}

export const clePiece = (p) => (p.type === 'CERTIFICAT' ? `CERTIFICAT-${p.apprenant}` : p.type)

// ---- SCRUM-292 : encaisser un paiement et relancer ----

export const MOYENS = [['VIREMENT', 'Virement'], ['CHEQUE', 'Chèque'], ['CARTE', 'Carte bancaire'], ['CPF', 'CPF (Caisse des Dépôts)'],
  ['FRANCE_TRAVAIL', 'France Travail'], ['OPCO', 'OPCO'], ['ESPECES', 'Espèces']]

// Date du jour (heure du poste) au format AAAA-MM-JJ
export function aujourdhuiIso(jour = new Date()) {
  const deux = (n) => String(n).padStart(2, '0')
  return `${jour.getFullYear()}-${deux(jour.getMonth() + 1)}-${deux(jour.getDate())}`
}

// Échéance dépassée : la facture peut être relancée (en retard, ou payée en partie après l'échéance)
export const echeancePassee = (f, aujourdhui = aujourdhuiIso()) => Boolean(f.date_echeance) && f.date_echeance < aujourdhui
export const peutEtreRelancee = (f) => f.etat === 'EN_RETARD' || (f.etat === 'PAYEE_PARTIE' && echeancePassee(f))

// Message de la fenêtre « Enregistrer un paiement », selon le montant saisi (en centimes pour éviter les arrondis)
export function messagePaiement(saisie, reste) {
  const montant = Math.round(nombre(saisie) * 100)
  const centimesReste = Math.round(Number(reste) * 100)
  if (!Number.isFinite(montant) || montant <= 0) return { ton: 'alerte', texte: '⚠ Indiquez un montant supérieur à 0.', bloque: true }
  if (montant > centimesReste) return { ton: 'alerte', texte: `⚠ Le montant dépasse le reste à payer (${euros(reste)}).`, bloque: true }
  if (montant === centimesReste) return { ton: 'ok', texte: '✓ La facture sera soldée.', bloque: false }
  return { ton: 'info', bloque: false,
    texte: `ℹ Paiement partiel : il restera ${euros((centimesReste - montant) / 100)} à payer. La facture passera en « Payée en partie ».` }
}

// POST /factures/<id>/paiements/ -> { reste_ttc, etat } ; erreur : `champs` = { montant: message, … }
export async function enregistrerPaiement(id, corps) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/factures/${encodeURIComponent(id)}/paiements/`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || MESSAGE_ERREUR_SERVEUR, champs)
  }
  return json
}

// POST /factures/<id>/relancer/ -> { date_relance } (e-mail de rappel avec la facture)
export const relancerFacture = (id) => appel(`/factures/${encodeURIComponent(id)}/relancer/`, {})

// ---- SCRUM-293 : brouillons et avoirs ----

// DELETE /factures/<id>/ : supprimer un brouillon (ses apprenants redeviennent à facturer)
export const supprimerBrouillon = (id) => appel(`/factures/${encodeURIComponent(id)}/`, null, 'DELETE')

// PUT /factures/<id>/ : modifier un brouillon (mêmes données que la création) ; erreur : `champs` comme la création
export async function modifierFacture(id, corps) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/factures/${encodeURIComponent(id)}/`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || MESSAGE_ERREUR_SERVEUR, champs)
  }
  return json
}

// Fenêtre « Modifier la facture » : les valeurs du brouillon par-dessus les valeurs de départ ; un salarié absent du
// brouillon est décoché ; un montant différent du prix compte comme modifié à la main
export function formulaireBrouillon(prep, client, brouillon) {
  const initial = formulaireInitial(prep, client)
  const lignes = Object.fromEntries(brouillon.lignes.map((l) => [l.apprenant, l]))
  return {
    ...initial, debut: brouillon.date_debut, fin: brouillon.date_fin, duree: Number(brouillon.duree_prevue_heures),
    prix: brouillon.prix_unitaire_ht, convention: brouillon.numero_convention, financeur: brouillon.financeur, delai: brouillon.delai_paiement,
    adresse: brouillon.adresse || initial.adresse,
    lignes: initial.lignes.map((l) => {
      const b = lignes[l.id]
      if (!b) return { ...l, coche: false }
      return { ...l, coche: true, heures: Number(b.heures_realisees), dossier: b.numero_dossier_opco || l.dossier, montant: b.montant_ht,
        modifie: Number(b.montant_ht) !== Number(brouillon.prix_unitaire_ht) }
    }),
  }
}

// Client du brouillon : dans la liste, sinon un salarié facturé à titre personnel (retrouvé dans son entreprise)
export function clientDuBrouillon(prep, brouillon) {
  const cle = `${brouillon.client.type}-${brouillon.client.id}`
  const client = prep.clients.find((c) => cleClient(c) === cle)
  if (client) return { client, perso: null }
  const salarie = prep.clients.flatMap((c) => c.salaries).find((s) => s.id === brouillon.client.id)
  return { client: salarie ? particulierDe(salarie) : prep.clients[0], perso: salarie || null }
}

export const MOTIFS_AVOIR = [['ERREUR', 'Erreur sur la facture'], ['CHANGEMENT_PAYEUR', 'Changement de payeur'],
  ['FORMATION_ANNULEE', 'Formation annulée']]

// POST /factures/<id>/avoir/ { motif } -> { id, numero, facture }
export const creerAvoir = (id, motif) => appel(`/factures/${encodeURIComponent(id)}/avoir/`, { motif })
