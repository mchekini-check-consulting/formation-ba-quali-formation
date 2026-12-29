// SCRUM-308 : remplir une nouvelle formation avec l'IA. Parcours sur l'écran et le backend (faux fournisseur IA de
// SCRUM-307, aucun appel réseau) : bandeau, fenêtre « quelques phrases », blocs proposés, rien d'enregistré.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('quelques phrases : l’IA remplit les blocs, rien n’est enregistré avant Valider', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/formations/nouvelle')
  await expect(page.getByRole('region', { name: 'Gagnez du temps avec l’IA' })).toBeVisible()
  await page.getByRole('button', { name: 'Décrire en quelques phrases' }).click()
  const fenetre = page.getByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })
  await fenetre.getByLabel('Décrivez votre formation').fill('Excel niveau intermédiaire, 14 h en présentiel, pour des salariés.')
  await fenetre.getByRole('button', { name: '✨ Remplir les blocs' }).click()

  await expect(page.getByText('L’IA a préparé 3 blocs à partir de votre description')).toBeVisible()
  await expect(page.getByLabel('Intitulé de la formation')).toHaveValue('Texte proposé')
  await expect(page.getByRole('button', { name: 'Objectifs : proposé par l’IA, à relire' })).toContainText('✨ Proposé · à relire')
  await expect(page.getByRole('button', { name: /^Formateurs :/ })).toContainText('À compléter')
  await expect(page.getByRole('button', { name: /^Indicateurs de résultats :/ })).toContainText('Calculé après les sessions')
  await page.screenshot({ path: process.env.CAPTURE_308 || 'test-results/scrum-308.png', fullPage: true })

  await page.getByRole('button', { name: 'Quitter sans sauvegarder' }).click()
  await page.getByRole('dialog', { name: 'Quitter sans sauvegarder ?' }).getByRole('button', { name: 'Quitter sans sauvegarder' }).click()
  await expect(page).toHaveURL(/\/formations$/)
  const formations = await (await page.request.get('/api/formations/')).json()
  expect(formations).toEqual([])
})
