// Parcours « Signature électronique sur un modèle de la formation » (évolution SCRUM-249 / SCRUM-262) : contrat copié
// pour la formation avant l'ajout de la signature ; dans son dossier, la carte permet de l'ajouter, « Enregistrer »,
// puis « Envoyer pour signature » prend le modèle de la formation et propose le particulier de la session.
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from '../outils'

async function creer(requete, chemin, data, methode = 'post') {
  const reponse = await requete[methode](`/api${chemin}`, { data })
  expect(reponse.ok(), await reponse.text()).toBe(true)
  return reponse.json()
}

test('ajouter la signature au contrat d’une formation, puis l’envoyer', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel avancé')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const paul = await creer(page.request, '/apprenants/', { prenom: 'Paul', nom: 'Garnier', email: emailUnique('paul'), statut: 'PARTICULIER' })
  const claire = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Claire', nom: 'Martin', email: emailUnique('claire') })
  await creer(page.request, '/sessions/', { formation: formation.id, formateurs: [claire.id], date_debut: '2027-01-12',
    date_fin: '2027-01-13', duree_heures: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', nombre_places: 8, apprenants: [paul.id] })
  // Copie du contrat pour la formation, faite avant toute signature
  const { contenu } = await (await page.request.get('/api/modeles/contrat')).json()
  await creer(page.request, `/formations/${formation.id}/modeles/CONTRAT/`, { contenu })

  // Sans signature : envoi bloqué, avec « Ajouter la signature » qui ouvre la carte du dossier
  await page.goto(`/bibliotheque/formations/${formation.id}/contrat`)
  await expect(page.getByRole('textbox', { name: 'Contrat de formation' })).toBeVisible()
  await page.getByRole('button', { name: 'Envoyer pour signature' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Envoyer pour signature' })
  await expect(fenetre.getByText('Ce document n’a pas encore de zone de signature', { exact: false })).toBeVisible()
  await fenetre.getByRole('button', { name: 'Ajouter la signature' }).click()

  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText('Document enregistré pour la formation « Excel avancé ».')).toBeVisible()

  // L'envoi prend le modèle de la formation avec sa signature
  await page.getByRole('button', { name: 'Envoyer pour signature' }).click()
  await expect(fenetre.getByText(/version envoyée : Modèle de la formation/)).toBeVisible()
  await expect(fenetre.locator('.ens-personne', { hasText: 'Paul Garnier' }).getByRole('checkbox')).toBeChecked()

  // Le document type n'a pas de signature
  const documentType = await (await page.request.get('/api/modeles/contrat')).json()
  expect(documentType.signature).toBeNull()
})
