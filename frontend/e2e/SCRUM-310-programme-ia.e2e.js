// SCRUM-310 : séquences du programme proposées par l'IA. Parcours sur l'écran et le backend (faux fournisseur IA) :
// objectifs et durée proposés, « Proposer les séquences avec l'IA », « Valider le programme », séquences enregistrées.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('programme proposé par l’IA, validé puis enregistré avec la formation', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/formations/nouvelle')
  await page.getByRole('button', { name: 'Décrire en quelques phrases' }).click()
  await page.getByLabel('Décrivez votre formation').fill('Excel niveau intermédiaire, 14 h en présentiel, pour des salariés.')
  await page.getByRole('button', { name: '✨ Remplir les blocs' }).click()
  await expect(page.getByText(/^L’IA a préparé \d+ blocs/)).toBeVisible()
  await page.getByLabel('Durée (en heures)').fill('14')

  // Programme vide : l'IA découpe la formation en séquences reliées à l'objectif proposé, 14 h au total
  await page.locator('.prog-cta').click()
  const fenetre = page.getByRole('dialog', { name: 'Programme' })
  await fenetre.getByRole('button', { name: '✨ Proposer les séquences avec l’IA' }).click()
  await expect(fenetre.getByText(/^L’IA a découpé le programme en \d+ séquences? et les a reliées à vos objectifs\.$/)).toBeVisible()
  await expect(fenetre.getByText('Durée totale : 14 h = durée de la formation')).toBeVisible()
  await expect(page.locator('.prog-cta')).toContainText('· à relire')
  await fenetre.getByRole('button', { name: 'Valider le programme' }).click()
  await expect(page.locator('.prog-cta')).toContainText(/✓ \d+ séquences?/)

  await page.getByRole('button', { name: 'Enregistrer en brouillon' }).click()
  await expect(page).toHaveURL(/\/formations$/)
  const [resume] = await (await page.request.get('/api/formations/')).json()
  const formation = await (await page.request.get(`/api/formations/${resume.id}/`)).json()
  expect(formation.sequences.length).toBeGreaterThan(0)
  expect(formation.sequences.reduce((total, s) => total + Number(s.duree_heures), 0)).toBe(14)
  expect(formation.ia_a_relire).not.toContain('programme')
})
