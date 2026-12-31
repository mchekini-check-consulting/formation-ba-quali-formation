// SCRUM-313 : page Agent IA. Parcours sur l'écran et le backend : entrée du menu cliquable pour le gestionnaire,
// page sans questionnaire à analyser (le faux fournisseur IA n'est pas appelé).
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('Agent IA : menu et page sans réponse à analyser', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/tableau-de-bord')
  await page.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: /Agent IA/ }).click()
  await expect(page).toHaveURL(/\/agent-ia$/)
  await expect(page.getByRole('heading', { name: 'Agent IA', level: 1 })).toBeVisible()
  await expect(page.getByText('Pas encore de réponses à analyser. Les questionnaires apparaîtront ici dès que les réponses seront reçues.')).toBeVisible()
  await expect(page.getByText('Les actions d’amélioration apparaîtront ici.')).toBeVisible()
  const reponse = await page.request.post('/api/agent-ia/analyser/')
  expect(reponse.status()).toBe(400)
})
