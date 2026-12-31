// Parcours Émargement, lot A (SCRUM-263 à 265) : onglet Émargement de la session, feuille en consultation,
// « Lancer » : signature du formateur puis QR code ; QR code scanné ; lien personnel du formateur ; Paramètres.
// Pour lancer à toute heure, les horaires des demi-journées sont réglés de 0 h 00 à 23 h 59 (Paramètres) ; un samedi
// ou un dimanche, il n'y a pas de feuille du jour (RG-E02) : le lancement n'est alors pas vérifié.
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

// Date du jour à Paris (fuseau du serveur), au format AAAA-MM-JJ
const aujourdHui = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const jourOuvre = () => ![0, 6].includes(new Date(`${aujourdHui()}T12:00:00Z`).getUTCDay())

async function creer(requete, chemin, data, methode = 'post') {
  const reponse = await requete[methode](`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

test('lancer la demi-journée : signature du formateur, QR code, page de l’apprenant, lien du formateur', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creer(page.request, '/organisme/emargement/', { matin_debut: '00:00', matin_fin: '23:59',
    apres_midi_debut: '00:00', apres_midi_fin: '23:59' }, 'put')
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const jour = aujourdHui()
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: jour, date_fin: jour,
    duree_heures: '7', modalite: 'PRESENTIEL', lieu: 'Lyon, salle A', nombre_places: 8, formateurs: [formateur.id],
    apprenants: [apprenant.id] })

  // SCRUM-263 : onglet Émargement, juste après Planning
  await page.goto(`/sessions/${session.id}`)
  await page.getByRole('tab', { name: 'Émargement' }).click()
  test.skip(!jourOuvre(), 'Samedi ou dimanche : pas de feuille aujourd’hui (RG-E02)')
  const matin = page.getByRole('article', { name: /^Matin/ })
  await expect(matin.getByText('À lancer')).toBeVisible()

  // RG-E47 : la feuille en consultation, en pleine page
  await matin.getByRole('button', { name: 'Ouvrir' }).click()
  // Titre du haut de la feuille, écrit par le modèle (apostrophe droite ou typographique)
  await expect(page.getByRole('heading', { name: /FEUILLE D['’]ÉMARGEMENT/ })).toBeVisible()
  // SCRUM-270 : chaque ligne a maintenant sa cellule « Actions pour Paul Garnier »
  await expect(page.getByRole('cell', { name: 'Paul Garnier', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'En salle · Lyon, salle A' })).toBeVisible()
  await page.getByRole('link', { name: /Émargement de la session/ }).click()

  // SCRUM-265 : « Lancer » : la signature du formateur est obligatoire, puis le QR code s'affiche
  await page.getByRole('article', { name: /^Matin/ }).getByRole('button', { name: '▶ Lancer' }).click()
  const ouvrir = page.getByRole('button', { name: 'Signer et ouvrir la demi-journée' })
  await ouvrir.click()
  await expect(page.getByText('Signez dans le cadre pour ouvrir la demi-journée.')).toBeVisible()
  const cadre = page.getByRole('img', { name: 'Signature du formateur' })
  const boite = await cadre.boundingBox()
  await page.mouse.move(boite.x + 30, boite.y + 40)
  await page.mouse.down()
  await page.mouse.move(boite.x + 160, boite.y + 90, { steps: 8 })
  await page.mouse.up()
  await ouvrir.click()
  await expect(page.getByRole('img', { name: 'QR code à scanner pour signer sa présence' })).toBeVisible()
  await expect(page.getByText(/Nouveau code dans \d s/)).toBeVisible()
  await expect(page.getByText('0/1 signés')).toBeVisible()
  // SCRUM-269 (RG-E13) : « Envoyer le lien » sur la ligne de l'apprenant qui n'a pas signé (pas de serveur d'e-mails
  // pendant les tests : le refus s'affiche)
  await page.getByRole('button', { name: 'Envoyer le lien à Paul Garnier' }).click()
  await expect(page.getByRole('alert')).toContainText('Le lien n’a pas pu être envoyé')

  // RG-E07 ; SCRUM-268 : le QR code scanné ouvre la page de l'apprenant, sans compte : « Qui êtes-vous ? », puis le
  // code par e-mail (pas de serveur d'e-mails pendant les tests : « Le code n'a pas pu être envoyé »)
  const feuilles = (await (await page.request.get(`/api/sessions/${session.id}/emargement/`)).json()).feuilles
  const ouverte = feuilles.find((f) => f.statut === 'EN_COURS')
  const { jeton } = await (await page.request.get(`/api/sessions/${session.id}/emargement/${ouverte.id}/qr`)).json()
  await page.goto(`/emargement/scan/${jeton}`)
  await expect(page.getByText('Excel intermédiaire')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Qui êtes-vous ?' })).toBeVisible()
  await page.getByRole('button', { name: 'Paul Garnier' }).click()
  await expect(page.getByRole('alert')).toHaveText('Le code n’a pas pu être envoyé. Prévenez votre formateur.')
  await page.goto('/emargement/scan/faux-jeton')
  await expect(page.getByRole('alert')).toContainText('Ce QR code n’est pas valable')

  // SCRUM-264 : le lien personnel du formateur, sans compte : ses demi-journées, celle du matin « En cours »
  const { chemin } = await (await page.request.get(`/api/sessions/${session.id}/formateurs/${formateur.id}/lien`)).json()
  await page.context().clearCookies()
  await page.goto(chemin)
  await expect(page.getByRole('heading', { name: 'Émargement · Excel intermédiaire' })).toBeVisible()
  await expect(page.getByText(/^En cours/)).toBeVisible()
})

test('Paramètres › Émargement : valeurs par défaut et enregistrement', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/parametres/emargement') // SCRUM-303 : une adresse par rubrique
  const carte = page.getByRole('region', { name: 'Émargement' })
  await expect(carte.getByLabel('Retard à partir de')).toHaveValue('15')
  await carte.getByLabel('Retard à partir de').selectOption('30')
  // Rien n'est enregistré avant « Enregistrer »
  await carte.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Réglages d’émargement enregistrés.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Émargement' }).getByLabel('Retard à partir de')).toHaveValue('30')
})
