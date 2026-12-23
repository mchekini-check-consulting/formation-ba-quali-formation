import { CarteEmargement } from '../emargement/CarteEmargement'
import { CarteEmails } from './CarteEmails'
import { CarteFacturation } from './CarteFacturation'
import { CarteYousign } from './CarteYousign'
import { CarteProfil } from './CarteProfil'

// SCRUM-303 : rubriques de la page Paramètres, dans l'ordre des tuiles de l'accueil (maquette SCRUM-303).
// Une rubrique sans `composant` affiche la carte « Bientôt disponible » : les US suivantes (SCRUM-304 Identité,
// Contacts, Conditions de vente) n'ont qu'à brancher leur composant et l'état de leur tuile.
// `motsCles` : mots trouvés par la recherche de l'accueil, en plus du titre et de la description.
// `gestionnaire` : rubrique réservée au gestionnaire du centre, tuile cachée pour les autres comptes.
export const GROUPES = ['Organisme', 'Fonctionnement', 'Intégrations', 'Mon compte']

export const RUBRIQUES = [
  { id: 'identite', groupe: 'Organisme', libelle: 'Identité du centre', icone: 'batiment',
    description: 'Raison sociale, SIRET, adresse, NDA, logo',
    motsCles: ['organisme', 'nom', 'siren', 'déclaration d’activité', 'numéro', 'ville', 'région'],
    phrase: 'Ces informations apparaissent dans vos conventions, convocations, attestations et factures.' },
  { id: 'contacts', groupe: 'Organisme', libelle: 'Contacts et référents', icone: 'personne',
    description: 'Représentant légal, coordonnées, référent handicap',
    motsCles: ['téléphone', 'e-mail', 'fonction', 'contact des stagiaires', 'qualiopi'],
    phrase: 'Les personnes et adresses à indiquer dans vos documents (exigences Qualiopi : référent handicap, contact des stagiaires).' },
  { id: 'facturation', groupe: 'Organisme', libelle: 'Facturation', icone: 'tarif', gestionnaire: true,
    description: 'Identité légale, banque, TVA, affichage des montants',
    motsCles: ['iban', 'bic', 'rcs', 'facture', 'numérotation', 'échéance', 'pénalités', 'ht', 'ttc', 'tva', 'capital',
      'forme juridique', 'banque', 'délai', 'indemnité'],
    phrase: 'Identité légale, banque, TVA et valeurs par défaut de vos factures.', composant: CarteFacturation },
  { id: 'conditions-de-vente', groupe: 'Organisme', libelle: 'Conditions de vente', icone: 'doc',
    description: 'Annulation, dédit, abandon, médiateur, tribunal',
    motsCles: ['cgv', 'conditions générales', 'contrat', 'remboursement'],
    phrase: 'Reprises dans vos conditions générales de vente (CGV) et vos contrats de formation.' },
  { id: 'emails', groupe: 'Fonctionnement', libelle: 'E-mails', icone: 'enveloppe', gestionnaire: true,
    description: 'Adresse d’envoi et message des envois',
    motsCles: ['mail', 'courriel', 'objet', 'texte', 'étiquettes', 'expéditeur'],
    phrase: 'L’adresse d’envoi et le message utilisés pour tous vos envois de documents.', composant: CarteEmails },
  { id: 'emargement', groupe: 'Fonctionnement', libelle: 'Émargement', icone: 'emargement',
    description: 'Retards, rappels, horaires par défaut',
    motsCles: ['absence', 'présence', 'signature des apprenants', 'matin', 'après-midi', 'entreprise', 'qr code'],
    phrase: 'Ces réglages valent pour toutes les sessions. La clôture automatique (30 minutes après la fin) et le QR code (5 secondes) ne se règlent pas.',
    composant: CarteEmargement },
  { id: 'signature-electronique', groupe: 'Intégrations', libelle: 'Signature électronique', icone: 'pen',
    description: 'Connexion à Yousign',
    motsCles: ['yousign', 'api', 'sandbox', 'convention', 'contrat'],
    phrase: 'Connexion à Yousign pour faire signer conventions et contrats. Rien n’est à saisir ici.', composant: CarteYousign },
  { id: 'profil', groupe: 'Mon compte', libelle: 'Mon profil', icone: 'personne',
    description: 'Nom, e-mail, mot de passe',
    motsCles: ['compte', 'prénom', 'connexion'],
    phrase: 'Vos informations personnelles de connexion.', composant: CarteProfil, bientot: true },
]

export const adresseRubrique = (id) => `/parametres/${id}`

// Recherche sans tenir compte des majuscules ni des accents (« Émargement » est trouvé par « emarg »)
export const sansAccents = (texte) => texte.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function correspond(rubrique, recherche) {
  const terme = sansAccents(recherche.trim())
  if (!terme) return true
  return [rubrique.libelle, rubrique.description, ...rubrique.motsCles].some((t) => sansAccents(t).includes(terme))
}

// État en bas d'une tuile : { type: 'a-completer', nombre } ou { type: 'a-completer', texte } (orange, « ● … »),
// { type: 'ok', texte } (vert, « ✓ Complet » ou « ✓ Connecté »), { type: 'bientot' } ; sans état : « Modifier → »
export function texteACompleter({ nombre, texte }) {
  if (texte) return texte
  return `${nombre} information${nombre > 1 ? 's' : ''} à compléter`
}
