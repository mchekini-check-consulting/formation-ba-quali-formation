// SCRUM-303 : page Paramètres en tuiles. Accueil : recherche et tuiles par groupe ; une tuile ouvre sa rubrique
// (fil d'Ariane) ; CA2 : « Émargement » affiche ses réglages, qui fonctionnent comme avant.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('Paramètres : tuiles, recherche, rubrique Émargement comme avant et retour à l’accueil', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/sessions')
  await page.getByRole('button', { name: 'Profil' }).click()
  await page.getByRole('menuitem', { name: 'Paramètres' }).click()

  // Accueil : recherche et tuiles ; compte gestionnaire : tuile E-mails ; backend des tests : Yousign connecté
  await expect(page).toHaveURL(/\/parametres$/)
  const recherche = page.getByRole('searchbox', { name: 'Rechercher un réglage' })
  await expect(page.getByRole('link', { name: /^Identité du centre/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^E-mails/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Mon profil/ })).toContainText('Bientôt')
  await expect(page.getByRole('link', { name: /^Signature électronique/ })).toContainText('✓ Connecté')

  // La recherche filtre pendant la frappe
  await recherche.fill('retard')
  await expect(page.locator('.par-tuile')).toHaveCount(1)
  await recherche.fill('zzz')
  await expect(page.getByText('Aucun réglage ne correspond à « zzz ».')).toBeVisible()
  await recherche.fill('')

  // CA2 : « Émargement » : les réglages actuels, enregistrés comme avant ; l'adresse rouvre la même rubrique
  await page.getByRole('link', { name: /^Émargement/ }).click()
  await expect(page).toHaveURL(/\/parametres\/emargement$/)
  const ariane = page.getByRole('navigation', { name: 'Fil d’Ariane' })
  await expect(ariane).toContainText('Émargement')
  const rubrique = page.getByRole('region', { name: 'Émargement' })
  await rubrique.getByLabel('Retard à partir de').selectOption('10')
  await rubrique.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Réglages d’émargement enregistrés.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Émargement' }).getByLabel('Retard à partir de')).toHaveValue('10')

  // « ← Paramètres » revient à l'accueil
  await page.getByRole('navigation', { name: 'Fil d’Ariane' }).getByRole('link', { name: '← Paramètres' }).click()
  await expect(page).toHaveURL(/\/parametres$/)
  await expect(recherche).toBeVisible()
})
