// SCRUM-309 : relire et valider les blocs proposés par l'IA. Parcours sur l'écran et le backend (faux fournisseur IA) :
// « Valider ce bloc », brouillon qui garde les blocs à relire et les sources, « Tout accepter », « Valider » refusé tant
// qu'il reste des éléments à compléter.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('blocs à relire : validés un par un ou tous ensemble, gardés dans le brouillon', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/formations/nouvelle')
  await page.getByRole('button', { name: 'Décrire en quelques phrases' }).click()
  await page.getByLabel('Décrivez votre formation').fill('Excel niveau intermédiaire, 14 h en présentiel, pour des salariés.')
  await page.getByRole('button', { name: '✨ Remplir les blocs' }).click()
  await expect(page.getByText('L’IA a préparé 3 blocs à partir de votre description')).toBeVisible()

  // Objectifs : « Rédigé par l'IA », puis « Valider ce bloc »
  await page.getByRole('button', { name: 'Objectifs : proposé par l’IA, à relire' }).click()
  await expect(page.getByRole('dialog').getByText('✨ Rédigé par l’IA')).toBeVisible()
  await page.getByRole('button', { name: 'Valider ce bloc' }).click()
  await expect(page.getByRole('button', { name: 'Objectifs : validé' })).toContainText('✓ Validé')

  // Brouillon : les blocs encore à relire et les sources sont enregistrés
  await page.getByLabel('Durée (en heures)').fill('14')
  await page.getByRole('button', { name: 'Enregistrer en brouillon' }).click()
  await expect(page).toHaveURL(/\/formations$/)
  const [resume] = await (await page.request.get('/api/formations/')).json()
  const formation = await (await page.request.get(`/api/formations/${resume.id}/`)).json()
  expect(formation.ia_a_relire).toEqual(['positionnement', 'suivi'])
  expect(formation.ia_sources).toMatchObject({ intitule: 'IA', objectifs: 'IA' })

  // Rouvert : « Tout accepter », puis « Valider » refusé tant que d'autres blocs sont à compléter
  await page.goto(`/formations/${resume.id}/modifier`)
  await expect(page.getByText('Blocs proposés par l’IA')).toBeVisible()
  await page.getByRole('button', { name: 'Tout accepter' }).click()
  await expect(page.getByText('Tous les blocs proposés ont été relus.')).toBeVisible()
  await page.getByRole('button', { name: 'Valider', exact: true }).click()
  await expect(page.getByText(/^Encore \d+ éléments à relire ou compléter$/)).toBeVisible()
  await page.getByRole('button', { name: 'Enregistrer en brouillon' }).click()
  await expect(page).toHaveURL(/\/formations$/)
  const relu = await (await page.request.get(`/api/formations/${resume.id}/`)).json()
  expect(relu.ia_a_relire).toEqual([])
})
