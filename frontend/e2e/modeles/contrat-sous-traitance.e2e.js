// Parcours RG-M01 : nouveau document type « Contrat de sous-traitance » (à signer : le formateur et l'organisme,
// RG-S04) ; la feuille d'émargement reste un document type, sans signature électronique (décision BA du 04/12/2026)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon, emailUnique } from '../outils'

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.status(), await reponse.text()).toBe(201)
  return reponse.json()
}

test('contrat de sous-traitance à signer ; feuille d’émargement sans signature électronique', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/documents-types')

  // CA10 : le contrat de sous-traitance est dans les Documents types, la feuille d'émargement y reste
  await expect(page.locator('article.mod-modele')).toHaveCount(10) // SCRUM-297 : + le règlement intérieur
  await expect(page.getByRole('article', { name: 'Contrat de sous-traitance' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Feuille d\'émargement' })).toBeVisible()

  // Proposé dans « Créer un document › À partir de la Bibliothèque », comme la feuille d'émargement
  await creerFormationBrouillon(page, 'Management d’équipe')
  await page.goto('/bibliotheque')
  await page.locator('.bib-tuile-creer').click()
  const fenetre = page.getByRole('dialog', { name: /Créer un document/ })
  await fenetre.getByRole('radio', { name: /À partir de la Bibliothèque/ }).check()
  const modeles = fenetre.getByLabel('Modèle')
  await expect(modeles.locator('option', { hasText: 'Contrat de sous-traitance' })).toHaveCount(1)
  await expect(modeles.locator('option', { hasText: 'Feuille d\'émargement' })).toHaveCount(1)
  await fenetre.getByRole('button', { name: 'Annuler' }).click()

  // CA10 : le texte du prototype ; carte « Signature électronique » : le formateur et l'organisme, n'importe quel ordre
  await page.goto('/bibliotheque/documents-types/contrat_sous_traitance')
  const document = page.getByRole('textbox', { name: 'Contrat de sous-traitance' })
  await expect(document.getByRole('heading', { name: 'CONTRAT DE SOUS-TRAITANCE' })).toBeVisible()
  await expect(document).toContainText('indicateur 27')
  await page.getByRole('button', { name: /^Signature électronique/ }).click()
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await expect(carte.getByRole('checkbox', { name: /Le formateur/ })).toBeChecked()
  await expect(carte.getByRole('checkbox', { name: /L’organisme/ })).toBeChecked()
  await expect(carte.getByRole('checkbox', { name: /L’apprenant/ })).not.toBeChecked()
  await expect(carte.getByRole('radio', { name: /Peu importe l’ordre/ })).toBeChecked()

  // La feuille d'émargement : pas de carte « Signature électronique », le tableau d'émargement reste une variable
  await page.goto('/bibliotheque/documents-types/emargement')
  await expect(page.getByRole('textbox', { name: 'Feuille d\'émargement' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Signature électronique' })).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Variables' }).getByRole('button', { name: 'Tableau d\'émargement' }))
    .toBeVisible()
})

test('session : un contrat de sous-traitance pour le formateur externe seulement', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  const salariee = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Claire', nom: 'Martin', email: emailUnique('salariee'), statut: 'SALARIE' })
  const externe = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('externe'),
    statut: 'SOUS_TRAITANT', numero_nda: '11755555555' })
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Camille', nom: 'Dupont', email: emailUnique('apprenant'), statut: 'INDEPENDANT' })
  const session = await creer(page.request, '/sessions/', {
    formation: formation.id, date_debut: '2027-01-12', date_fin: '2027-01-13', duree_heures: '14', modalite: 'PRESENTIEL',
    lieu: 'Lyon, salle A', nombre_places: 8, formateurs: [salariee.id, externe.id], apprenants: [apprenant.id],
  })

  const contrat = await creer(page.request, `/sessions/${session.id}/documents/CONTRAT_SOUS_TRAITANCE/generer`)
  expect(contrat.nombre).toBe(1)
  const { documents } = await (await page.request.get(`/api/sessions/${session.id}/documents/`)).json()
  const genere = documents.find((d) => d.type === 'CONTRAT_SOUS_TRAITANCE').generes
  expect(genere.map((d) => d.destinataire)).toEqual(['Nadia Benali'])
  const pdf = await page.request.get(`/api/sessions/${session.id}/documents/${genere[0].id}/pdf`)
  expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF')
})
