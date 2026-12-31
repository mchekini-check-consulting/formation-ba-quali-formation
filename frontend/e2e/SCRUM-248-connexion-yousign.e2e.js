// Parcours « Connecter l'application à Yousign (sandbox) » (SCRUM-248) : carte des Paramètres, « Tester la connexion »
// (backend des tests branché sur une adresse fermée : échec affiché avec sa date, jamais le vrai Yousign) ; pas de webhook
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('Paramètres : carte Yousign, « Tester la connexion » avec le résultat et la date', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/sessions')
  // SCRUM-294 : Paramètres s'ouvre depuis le menu du profil (en haut à droite)
  await page.getByRole('button', { name: 'Profil' }).click()
  await page.getByRole('menuitem', { name: 'Paramètres' }).click()
  // SCRUM-303 : accueil en tuiles ; Yousign est dans la rubrique « Signature électronique »
  await expect(page).toHaveURL(/\/parametres$/)
  await page.getByRole('link', { name: /^Signature électronique/ }).click()
  await expect(page).toHaveURL(/\/parametres\/signature-electronique$/)
  const carte = page.getByRole('region', { name: 'Signature électronique (Yousign)' })
  await expect(carte.getByText('Connecté', { exact: true })).toBeVisible()
  await expect(carte.getByText('Sandbox (test)')).toBeVisible()
  await expect(carte.getByText('Webhook')).toHaveCount(0)
  await expect(carte.getByRole('status')).toHaveText('Pas encore testé')
  await expect(carte).not.toContainText('cle-fictive-e2e')

  // CA4 : résultat et date du test
  await carte.getByRole('button', { name: 'Tester la connexion' }).click()
  await expect(carte.getByRole('status')).toHaveText(/^\d{2}\/\d{2}\/\d{4} à \d{2}:\d{2} · échec : Yousign est injoignable\.$/)
  await expect(carte.getByText('Non connecté')).toBeVisible()
})
