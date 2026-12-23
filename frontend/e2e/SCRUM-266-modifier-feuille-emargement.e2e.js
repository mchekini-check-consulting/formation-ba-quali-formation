// Parcours SCRUM-266 « Modifier la feuille d'émargement » : sur une feuille à venir, retirer un apprenant, créer et
// ajouter une personne (inscrite à la session, présente sur les autres feuilles), changer de formateur (mention
// « Remplaçant »), suivi des modifications ; l'écran formateur du remplaçant ne montre que cette demi-journée.
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from './outils'

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}
// Le lundi d'après la semaine prochaine : deux jours de semaine, donc quatre feuilles « À venir »
function lundiProchain() {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + 7 + ((8 - d.getUTCDay()) % 7))
  return d.toISOString().slice(0, 10)
}
const lendemain = (iso) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10)

test('retirer, ajouter un apprenant et changer de formateur sur une feuille à venir', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const nadia = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('nadia') })
  await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Zoé', nom: 'Vidal', email: emailUnique('zoe') })
  const paul = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const ines = await creer(page.request, '/apprenants/', { prenom: 'Inès', nom: 'Moreau', email: emailUnique('ines'), statut: 'PARTICULIER' })
  const debut = lundiProchain()
  const session = await creer(page.request, '/sessions/', { formation: formation.id, date_debut: debut, date_fin: lendemain(debut),
    duree_heures: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, formateurs: [nadia.id],
    apprenants: [paul.id, ines.id] })

  await page.goto(`/sessions/${session.id}`)
  await page.getByRole('tab', { name: 'Émargement' }).click()
  await page.getByRole('article', { name: /^Matin/ }).first().getByRole('button', { name: 'Ouvrir' }).click()
  const feuille = page.getByRole('article', { name: /Feuille d’émargement/ })

  // CA1 : retirer Paul après confirmation
  await feuille.getByRole('button', { name: 'Actions pour Paul Garnier' }).click()
  await page.getByRole('menuitem', { name: 'Retirer de la feuille' }).click()
  await page.getByRole('button', { name: 'Retirer', exact: true }).click()
  await expect(page.getByText('Paul Garnier a été retiré de la feuille.')).toBeVisible()
  await expect(feuille.getByRole('cell', { name: 'Paul Garnier', exact: true })).toHaveCount(0)

  // CA4, CA5 : créer une personne (e-mail obligatoire) : inscrite à la session et ajoutée
  await feuille.getByRole('button', { name: '+ Ajouter un apprenant' }).click()
  await page.getByLabel('Ajouter un apprenant').fill('Julie Martin')
  await page.getByRole('button', { name: /Créer « Julie Martin »/ }).click()
  await page.getByRole('button', { name: 'Inscrire et ajouter à la feuille' }).click()
  await expect(page.getByRole('alert').first()).toContainText('Indiquez un e-mail valide')
  await page.getByLabel('E-mail').fill(emailUnique('julie'))
  await page.getByRole('button', { name: 'Inscrire et ajouter à la feuille' }).click()
  await expect(page.getByText('Julie Martin a été inscrit à la session et ajouté à la feuille.')).toBeVisible()
  await expect(feuille.getByRole('cell', { name: 'Julie Martin', exact: true })).toBeVisible()

  // CA6 : changer de formateur : Zoé « Remplaçant »
  await feuille.getByRole('button', { name: 'Actions pour le formateur' }).click()
  await page.getByRole('menuitem', { name: 'Changer de formateur' }).click()
  await page.getByLabel('Changer de formateur pour cette demi-journée').fill('vid')
  await page.getByRole('button', { name: /Zoé Vidal/ }).click()
  await expect(page.getByText(/Zoé Vidal assure cette demi-journée/)).toBeVisible()
  await expect(feuille.getByText('Remplaçant')).toBeVisible()

  // CA10 : suivi des modifications
  const modifications = page.getByRole('region', { name: 'Modifications' })
  await expect(modifications).toContainText('Paul Garnier · retiré de la feuille')
  await expect(modifications).toContainText('Julie Martin · créé, inscrit à la session et ajouté à la feuille')
  await expect(modifications).toContainText('Zoé Vidal · formateur changé pour cette demi-journée')

  // CA4 : Julie est aussi sur les autres feuilles ; Paul n'a été retiré que de la première
  const { feuilles } = await (await page.request.get(`/api/sessions/${session.id}/emargement/`)).json()
  const autre = await (await page.request.get(`/api/sessions/${session.id}/emargement/${feuilles[1].id}/`)).json()
  expect(autre.apprenants.map((a) => a.nom)).toEqual(expect.arrayContaining(['Paul Garnier', 'Julie Martin']))

  // CA7 : le lien du remplaçant ne vaut que pour sa demi-journée, à partir de la veille (ici, la semaine prochaine)
  const premiere = await (await page.request.get(`/api/sessions/${session.id}/emargement/${feuilles[0].id}/`)).json()
  await page.context().clearCookies()
  await page.goto(premiere.chemin_remplacant)
  await expect(page.getByRole('alert')).toContainText('Ce lien sera valable à partir du')
})
