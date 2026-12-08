// SCRUM-199 « Apprenant ajouté ou retiré en cours de route » : règles de la fenêtre « Que doit recevoir … ? »
// (maquettes 199_1 et 199_4), du bandeau « À envoyer vous-même » (199_5), de « Aussi envoyé à … » (199_2) et des
// messages de retrait (199_3 et 199_6).
import { dateFr } from './serviceApi'

const jourMois = (iso) => dateFr(iso).slice(0, 5)
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`

// Rien à proposer (ni envoi parti, ni envoi à venir, ni rappel) : pas de fenêtre (critère 6)
export const fenetreUtile = (arrivee) => arrivee.partis.length + arrivee.a_envoyer.length + arrivee.a_venir.length > 0

// Fenêtre du plan type (cases à cocher, « Plus tard » / « Valider ») ; sinon envois créés à la main (« Compris »)
export const avecChoix = (arrivee) => arrivee.partis.length > 0 || arrivee.a_venir.some((l) => !l.ajoute)

// Lignes de la fenêtre : cochées par défaut (sauf celles où il n'y a rien à envoyer), date modifiable pour les envois
// à venir. `ajoute` : envoi créé à la main, il y est déjà ajouté (pas de case).
export function lignesArrivee(arrivee) {
  const partis = arrivee.partis.map((l) => ({ ...l, coche: l.possible }))
  const aVenir = arrivee.a_venir.map((l) => ({ ...l, coche: true, depart: { date: l.date, heure: l.heure } }))
  return { partis, aVenir }
}

export const nombreCoches = ({ partis, aVenir }) =>
  partis.filter((l) => l.coche).length + aVenir.filter((l) => l.coche && !l.ajoute).length

export function resumeSelection({ partis, aVenir }) {
  const total = partis.filter((l) => l.possible).length + aVenir.filter((l) => !l.ajoute).length
  const maintenant = partis.filter((l) => l.coche).length
  const venir = aVenir.filter((l) => l.coche && !l.ajoute).length
  return `${maintenant + venir} sur ${total} ${total > 1 ? 'sélectionnés' : 'sélectionné'} · ${maintenant} à envoyer maintenant · ${venir} à venir`
}

// Corps de « Valider » (plan type) : envois partis cochés, envois à venir cochés. Envois créés à la main : rien, il y
// est déjà ajouté et une date changée pour lui est enregistrée dès le « Valider » de la petite fenêtre « Date d'envoi »
export const corpsArrivee = ({ partis, aVenir }) => ({
  envoyer: partis.filter((l) => l.coche).map((l) => l.id),
  a_venir: aVenir.filter((l) => l.coche && !l.ajoute).map((l) => ({ id: l.id, date: l.date, heure: l.heure })),
})

// « Envoi à part pour … » : envoi à part déjà enregistré (envoi créé à la main) ou date changée (plan type, à « Valider »)
export const aPart = (ligne) => Boolean(ligne.aPart) || dateChangee(ligne)

export const dateChangee = (ligne) => ligne.date !== ligne.depart.date || ligne.heure !== ligne.depart.heure

// Bandeau d'information (règles des SCRUM-175 et 230), seulement si la session a une convention ou un contrat :
// morceaux de texte, `fort` en gras
export function infoConventionContrat(arrivee) {
  if (!arrivee.convention_contrat) return null
  const { prenom, entreprise } = arrivee.apprenant
  if (entreprise) {
    const recue = arrivee.convention_recue ? ` (déjà reçue par ${entreprise})` : ''
    return [{ texte: `${prenom} travaille chez ${entreprise} : la ` }, { fort: 'convention' },
      { texte: ` va à son entreprise${recue} et aucun ` }, { fort: 'contrat' }, { texte: ' ne lui est envoyé.' }]
  }
  return [{ texte: `${prenom} s’inscrit à titre personnel : le ` }, { fort: 'contrat' }, { texte: ' lui est envoyé, pas la ' },
    { fort: 'convention' }, { texte: '.' }]
}

export const sousTitreChoix = (arrivee) => {
  const { prenom, nom, entreprise } = arrivee.apprenant
  const qui = entreprise ? `${prenom} ${nom} · ${entreprise}` : `${prenom} ${nom} · à titre personnel`
  return `${qui}. Les envois déjà partis sont envoyés maintenant à ${prenom}, qui rejoint les destinataires des envois à venir. Décochez ce qui ne concerne pas ${prenom}.`
}

// Rappel de la fenêtre (199_4) ; son entreprise peut aussi être concernée (convention créée à la main, par exemple)
export function texteRappel(arrivee) {
  const { prenom, nom, entreprise } = arrivee.apprenant
  const n = arrivee.a_envoyer.length
  if (arrivee.a_envoyer.every((l) => l.pour === `${prenom} ${nom}`)) {
    return `${prenom} n’a pas reçu ${pluriel(n, 'document déjà envoyé', 'documents déjà envoyés')} à ses camarades. Pensez à les lui envoyer.`
  }
  return `${pluriel(n, 'document déjà envoyé aux autres n’a', 'documents déjà envoyés aux autres n’ont')} pas été ${n > 1 ? 'envoyés' : 'envoyé'} à ${prenom} ou à son entreprise ${entreprise}. Envoyez-les avec « Envoyer » dans la fenêtre Destinataires de chaque envoi.`
}

// « Marc Petit a reçu 4 documents déjà envoyés et fait partie des destinataires des 5 envois à venir. » (formulations
// neutres : pas de civilité sur les fiches apprenant)
export function messageArrivee(apprenant, { recus, ajoutes }) {
  const nom = `${apprenant.prenom} ${apprenant.nom}`
  const parties = []
  if (recus) parties.push(`a reçu ${pluriel(recus, 'document déjà envoyé', 'documents déjà envoyés')}`)
  const aVenir = ajoutes > 1 ? `des ${ajoutes} envois à venir` : 'de 1 envoi à venir'
  if (ajoutes) parties.push(`fait partie des destinataires ${aVenir}`)
  return parties.length ? `${nom} ${parties.join(' et ')}.` : null
}

// Frise (199_2) : « Aussi envoyé à Marc Petit le 07/12 »
export const aussiEnvoye = (envoi) => (envoi.aussi || []).map((a) => `Aussi envoyé à ${a.nom} le ${jourMois(a.date)}`)

// Bandeau de l'onglet Documents (199_5) : un bloc par apprenant (ou entreprise) qui a des rappels « À envoyer
// vous-même » ; il disparaît quand le document lui est envoyé (« Envoyer » dans la fenêtre Destinataires)
export function rappelsParApprenant(liste) {
  const groupes = new Map()
  liste.forEach((envoi) => (envoi.a_envoyer || []).forEach((r) => {
    const cle = `${r.categorie}-${r.personne ?? r.nom}`
    if (!groupes.has(cle)) groupes.set(cle, { cle, nom: r.nom, entreprise: r.categorie === 'ENTREPRISE', lignes: [] })
    groupes.get(cle).lignes.push({ envoi, destinataire: r.id, depart: envoi.depart?.date || envoi.date })
  }))
  return [...groupes.values()]
}

export const titreRappels = (groupe) =>
  `${groupe.nom} n’a pas reçu ${pluriel(groupe.lignes.length, 'document envoyé', 'documents envoyés')} ${groupe.entreprise ? 'aux autres destinataires' : 'à ses camarades'}`

// « les 5 envois à venir » / « l'envoi à venir »
const lesEnvois = (n) => (n > 1 ? `les ${n} envois à venir` : 'l’envoi à venir')

// Fenêtre « Retirer … de la session ? » (199_6) : ce que le retrait change aux envois (formulations neutres)
export function textesRetrait(apercu, prenom) {
  if (!apercu) return []
  const textes = []
  if (apercu.envois) textes.push({ avant: `${prenom} ne recevra pas non plus `, fort: lesEnvois(apercu.envois), apres: ' (plan type et envois créés à la main).' })
  if (apercu.supprimes) {
    textes.push({ texte: apercu.supprimes > 1 ? `${apercu.supprimes} envois qui n’étaient que pour ${prenom} seront supprimés.` : `1 envoi qui n’était que pour ${prenom} sera supprimé.` })
  }
  if (apercu.entreprise) {
    const n = apercu.entreprise.envois
    textes.push({ texte: `Son entreprise ${apercu.entreprise.nom} n’a plus d’apprenant dans la session : ${lesEnvois(n)} ne lui ${n > 1 ? 'seront' : 'sera'} pas envoyé${n > 1 ? 's' : ''} non plus.` })
  }
  if (apercu.bloques) {
    textes.push({ texte: `${pluriel(apercu.bloques, 'envoi du plan type n’aura', 'envois du plan type n’auront')} plus de destinataire : blocage jusqu’à la prochaine inscription.` })
  }
  if (textes.length) textes.push({ texte: `Les documents déjà reçus par ${prenom} restent dans l’historique.` })
  return textes
}

// Message après le retrait (199_3)
export function messageRetrait(apprenant, retrait) {
  let texte = `Retrait de la session effectué pour ${apprenant.prenom} ${apprenant.nom}.`
  const n = retrait?.envois
  const pasEnvoyes = n > 1 ? `Les ${n} envois à venir ne lui seront pas envoyés` : 'L’envoi à venir ne lui sera pas envoyé'
  if (n) texte += ` ${pasEnvoyes}.`
  const e = retrait?.entreprise
  if (n && e) texte += ` Son entreprise ${e.nom} ne ${n > 1 ? 'les' : 'le'} recevra pas non plus.`
  else if (e) texte += ` Son entreprise ${e.nom} ne recevra pas ${lesEnvois(e.envois)}.`
  return texte
}

export const noteHistorique = (apprenant, retrait) =>
  (retrait?.recus ? `Les documents déjà envoyés à ${apprenant.prenom} restent dans l’historique.` : null)
