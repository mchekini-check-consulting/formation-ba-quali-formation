// SCRUM-249 « Ajouter la signature en bas d'un modèle dans la Bibliothèque » : qui signe, zones en bas du document et
// réglages enregistrés avec le modèle (champ `signature`, mêmes valeurs que backend/quali_formation/signature.py).

// RG-S01 : documents à signer (l'attestation d'assiduité est reportée, décision du 04/12/2026)
export const SIGNABLES = ['CONVENTION', 'CONTRAT', 'CONTRAT_SOUS_TRAITANCE', 'ATTESTATION', 'CERTIFICAT']
export const estSignable = (type) => SIGNABLES.includes(String(type).toUpperCase())

// RG-S16 : signataires, dans l'ordre des cases de la carte (l'ordre de signature est celui de `signataires`). `carte` : libellé de la case ; `precision` : entre
// parenthèses ; `zone` : titre de la zone ; `lignes` : variables de la zone (une ligne chacune)
export const SIGNATAIRES = [
  { code: 'entreprise', carte: 'L’entreprise cliente', precision: 'son signataire', zone: 'Pour l’entreprise',
    lignes: ['{{client_signataire}}', '{{client_signataire_fonction}} · {{client_nom}}'] },
  { code: 'apprenant', carte: 'L’apprenant', zone: 'Le stagiaire', lignes: ['{{apprenant_prenom}} {{apprenant_nom}}'] },
  { code: 'formateur', carte: 'Le formateur', zone: 'Le formateur', lignes: ['{{session_formateur}}'] },
  { code: 'organisme', carte: 'L’organisme', precision: 'vous', zone: 'Pour l’organisme',
    lignes: ['{{org_representant}}', '{{org_representant_fonction}} · {{org_nom}}'] },
]
const PAR_CODE = Object.fromEntries(SIGNATAIRES.map((s) => [s.code, s]))

// Cases cochées par défaut : convention -> entreprise + organisme ; contrat -> apprenant + organisme ; contrat de
// sous-traitance -> formateur + organisme (RG-S04) ; sinon organisme. Ordre : « Peu importe l'ordre »
const PAR_DEFAUT = {
  CONVENTION: ['entreprise', 'organisme'], CONTRAT: ['apprenant', 'organisme'], CONTRAT_SOUS_TRAITANCE: ['formateur', 'organisme'],
}

// RG-S18 : paramètres d'envoi (valeurs par défaut du modèle, modifiables à l'envoi)
export const VERIFICATIONS = [
  { valeur: 'email', libelle: 'Code par e-mail' }, { valeur: 'sms', libelle: 'Code par SMS' }, { valeur: 'aucune', libelle: 'Sans code' },
]
export const EXPIRATIONS = [7, 14, 30]
export const RELANCES = [
  { valeur: 2, libelle: 'Tous les 2 jours' }, { valeur: 3, libelle: 'Tous les 3 jours' }, { valeur: 0, libelle: 'Pas de relance' },
]

export const MESSAGE_AU_MOINS_UN = 'Gardez au moins une personne qui signe.'
export const MESSAGE_AJOUTEE = 'Signature ajoutée en bas du document. Pensez à enregistrer.'
export const MESSAGE_RETIREE = 'Signature retirée du document.'
export const AVERTISSEMENT_SANS_CODE = 'Sans code, la preuve de signature est plus faible.' // RG-S20

// Réglages de départ : ceux enregistrés avec le modèle, sinon les valeurs par défaut du document
export function reglageInitial(type, signature) {
  if (signature) return signature
  return { signataires: PAR_DEFAUT[String(type).toUpperCase()] || ['organisme'], ordre: 'libre', verification: 'email',
    expiration_jours: 14, relance_jours: 3 }
}

// Cocher ou décocher une personne. SCRUM-249 (compléments) : `signataires` est la liste ORDONNÉE de signature ; une
// personne cochée se met à la fin, une personne décochée sort de la liste ; null si plus personne ne signerait
export function basculerSignataire(signataires, code, coche) {
  const sans = signataires.filter((c) => c !== code)
  const suivants = coche ? [...sans, code] : sans
  return suivants.length ? suivants : null
}

// « Qui signe en premier ? » : la personne à la place `depuis` passe à la place `vers` (flèches ↑ ↓ ou poignée)
export function deplacerSignataire(signataires, depuis, vers) {
  if (vers < 0 || vers >= signataires.length || depuis === vers) return signataires
  const suivants = [...signataires]
  const [personne] = suivants.splice(depuis, 1)
  suivants.splice(vers, 0, personne)
  return suivants
}
export const signataire = (code) => PAR_CODE[code]

// SCRUM-249 (évolution) : résumé à côté du titre de la carte fermée
export function resumeSignature({ reglage, actif }) {
  if (!actif) return 'Aucune signature'
  const n = reglage.signataires.length
  if (n < 2) return '1 signataire'
  return `${n} signataires · ${reglage.ordre === 'ordonne' ? 'dans l’ordre des numéros' : 'dans n’importe quel ordre'}`
}

// Zones du bas du document, dans l'ordre de `signataires` : numérotées seulement « Dans l'ordre des numéros » à partir
// de 2 personnes (RG-S16)
export function zonesSignature(signataires, ordre) {
  const personnes = signataires.map((c) => PAR_CODE[c]).filter(Boolean)
  const plusieurs = personnes.length > 1
  const numerotees = plusieurs && ordre === 'ordonne'
  let titre = 'Signatures électroniques · Yousign'
  if (plusieurs) titre += numerotees ? ' · dans l’ordre des numéros' : ' · dans n’importe quel ordre'
  return { titre, zones: personnes.map((s, i) => ({ ...s, numero: numerotees ? i + 1 : null })) }
}

// SCRUM-262 (RG-S17) : document signé par l'organisme seul (certificat, attestation) : « Signer et envoyer »
export const organismeSeul = ({ reglage, actif }) => actif && reglage.signataires.length === 1
  && reglage.signataires[0] === 'organisme'
