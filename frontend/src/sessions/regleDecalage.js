// SCRUM-198 « Décaler les envois quand les dates changent » : règles de la fenêtre « Décaler les envois de la session ? »
// (maquette 198_1) et de l'alerte « Vérifiez avant de décaler » (maquette 198_2).
import { dateHeurePassee } from './regleEnvoi'
import { lendemain } from './reglePlanType'
import { dateFr } from './serviceApi'

export const AVANT = 'AVANT'
export const APRES = 'APRES'
const UN_JOUR = 86400000
const jourMois = (iso) => dateFr(iso).slice(0, 5)

// Nombre de jours entre deux dates ISO (négatif si la nouvelle est avant l'ancienne)
export const ecartJours = (ancienne, nouvelle) => Math.round((Date.parse(`${nouvelle}T12:00:00Z`) - Date.parse(`${ancienne}T12:00:00Z`)) / UN_JOUR)

export function ajouterJours(iso, n) {
  const jour = new Date(`${iso}T12:00:00Z`)
  jour.setUTCDate(jour.getUTCDate() + n)
  return jour.toISOString().slice(0, 10)
}

// Date choisie par le gestionnaire, retenue sur l'envoi par le serveur (date changée dans la fenêtre du plan type, avec
// le crayon, dans la fenêtre ou l'alerte de décalage, ou envoi créé à la main) ; un report automatique ne compte pas
export const dateChoisieParVous = (envoi) => Boolean(envoi.date_choisie)

const LIBELLES_CATEGORIES = { ENTREPRISE: 'Entreprises', APPRENANT: 'Apprenants', FORMATEUR: 'Formateurs' }

// « Entreprises (2) · Apprenants (3) » d'après les destinataires de l'envoi
export function resumeDestinataires(envoi) {
  const nombres = {}
  envoi.destinataires.forEach((d) => { nombres[d.categorie] = (nombres[d.categorie] || 0) + 1 })
  return Object.entries(nombres).map(([c, n]) => `${LIBELLES_CATEGORIES[c] || c} (${n})`).join(' · ')
}

export const nomEnvoi = (envoi) => envoi.nom_plan || envoi.elements.map((e) => e.nom).join(' + ') || 'Envoi'

// Envois non partis concernés par le changement de dates, avec leur nouvelle date proposée : avant la formation ->
// décalés comme le début, pendant et après -> comme la fin, même heure. Nouvelle date passée : lendemain à 09:00.
// Les envois dont le repère n'a pas bougé (début ou fin inchangé) ne sont pas proposés.
export function lignesDecalage(envois, ancien, nouveau, maintenant) {
  const ecartDebut = ecartJours(ancien.debut, nouveau.debut)
  const ecartFin = ecartJours(ancien.fin, nouveau.fin)
  return envois.filter((e) => e.statut !== 'ENVOYE').flatMap((e) => {
    const groupe = e.date < ancien.debut ? AVANT : APRES
    const ecart = groupe === AVANT ? ecartDebut : ecartFin
    if (ecart === 0) return []
    const decalee = ajouterJours(e.date, ecart)
    const passee = dateHeurePassee(decalee, e.heure, maintenant)
    const proposee = passee ? lendemain(maintenant) : { date: decalee, heure: e.heure }
    return [{
      id: e.id, nom: nomEnvoi(e), destinataires: resumeDestinataires(e), mode: e.mode, attente: e.attente,
      questionnaire: e.attente === 'QUESTIONNAIRE' || e.elements.some((x) => x.type === 'QUESTIONNAIRE'),
      groupe, ancienne: { date: e.date, heure: e.heure }, decalee, passee, choisie: dateChoisieParVous(e),
      proposee, date: proposee.date, heure: proposee.heure, coche: true, modifiee: false,
    }]
  })
}

// Nouvelle date choisie dans la fenêtre : c'est elle qui sera enregistrée, plus d'avertissement pour cet envoi
export const changerDateLigne = (ligne, date, heure) => ({ ...ligne, date, heure, modifiee: true })

export const cochees = (lignes) => lignes.filter((l) => l.coche)
// Date choisie qui sera décalée telle quelle ; une date passée (reportée au lendemain) n'est comptée qu'une fois, en passée
export const choisieActive = (l) => l.choisie && !l.passee && !l.modifiee
export const choisiesActives = (lignes) => cochees(lignes).filter(choisieActive)
export const passeesActives = (lignes) => cochees(lignes).filter((l) => l.passee && !l.modifiee)
export const alerteNecessaire = (lignes) => choisiesActives(lignes).length + passeesActives(lignes).length > 0

// Choix retenu sur l'envoi décalé : date choisie dans la fenêtre ou l'alerte (vrai), report automatique au lendemain
// (faux), sinon le choix d'avant
export const dateChoisieApres = (l) => (l.modifiee ? true : !l.passee && l.choisie)

// Corps de POST /sessions/<id>/envois/decaler (liste vide : « Ne rien décaler »)
export const corpsDecalage = (lignes) => ({
  envois: cochees(lignes).map((l) => ({ id: l.id, date: l.date, heure: l.heure, date_choisie: dateChoisieApres(l) })),
})

// ---- Libellés ----
const signe = (n) => (n > 0 ? `+${n}` : `−${-n}`)
const jours = (n) => `${signe(n)} ${Math.abs(n) > 1 ? 'jours' : 'jour'}`

// « Début : 18/01 → 18/12 (−31 jours) · Fin : 20/01 → 21/12 (−30 jours). »
export function resumeDates(ancien, nouveau) {
  const partie = (nom, a, n) => {
    const ecart = ecartJours(a, n)
    return ecart === 0 ? `${nom} : ${jourMois(a)} (inchangé)` : `${nom} : ${jourMois(a)} → ${jourMois(n)} (${jours(ecart)})`
  }
  return `${partie('Début', ancien.debut, nouveau.debut)} · ${partie('Fin', ancien.fin, nouveau.fin)}.`
}

// « suivent la date de début (−31 j) »
export const sousTitreGroupe = (groupe, ancien, nouveau) => (groupe === AVANT
  ? `suivent la date de début (${signe(ecartJours(ancien.debut, nouveau.debut))} j)`
  : `suivent la date de fin (${signe(ecartJours(ancien.fin, nouveau.fin))} j)`)

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`
export const libelleSelection = (lignes) => `${cochees(lignes).length} sur ${pluriel(lignes.length, 'envoi non parti sélectionné', 'envois non partis sélectionnés')}`
export const libellePassees = (n) => pluriel(n, 'date passée', 'dates passées')
export const libelleChoisies = (n) => pluriel(n, 'date choisie par vous', 'dates choisies par vous')
export const libelleDecaler = (n) => `Décaler ${pluriel(n, 'envoi', 'envois')}`
export const titreBandeau = (n) => (n > 1
  ? `${n} envois ont une date que vous aviez choisie vous-même.`
  : '1 envoi a une date que vous aviez choisie vous-même.')
export const texteBandeau = (n) => (n > 1
  ? 'Elle sera décalée aussi. Décochez-les ou changez leur date si vous voulez la garder.'
  : 'Elle sera décalée aussi. Décochez-le ou changez sa date si vous voulez la garder.')
export const titreChoisiesAlerte = (n) => (n > 1
  ? `${n} dates que vous aviez choisies vont être modifiées`
  : '1 date que vous aviez choisie va être modifiée')
export function titrePasseesAlerte(lignes) {
  const { date, heure } = lignes[0].proposee
  return lignes.length > 1
    ? `${lignes.length} dates sont déjà passées : ces envois partiront demain, le ${jourMois(date)} à ${heure}`
    : `1 date est déjà passée : cet envoi partira demain, le ${jourMois(date)} à ${heure}`
}

// Repère sous la nouvelle date : « Passée (18/11) : demain », « Nouvelle date choisie » ou « Décalé »
export function repereDecalage(ligne) {
  if (ligne.modifiee) return { texte: 'Nouvelle date choisie', classe: 'pt-choisie' }
  if (ligne.passee) return { texte: `Passée (${jourMois(ligne.decalee)}) : demain`, classe: 'pt-depassee' }
  if (ligne.choisie) return null // signalé par la pastille « Date choisie par vous »
  return { texte: 'Décalé', classe: 'pt-choisie' }
}

export const messageDecalage = (n) => (n === 0 ? '' : ` ${pluriel(n, 'envoi a été décalé', 'envois ont été décalés')}.`)
