// Parcours « Consulter les modèles génériques » (SCRUM-212) : cartes, message orange, ouverture d'un modèle
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

const MODELES = ['Convention de formation', 'Contrat de formation', 'Convocation', 'Attestation de fin de formation']

test('un nouveau compte voit ses 4 modèles génériques et ouvre la convocation', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/documents-types')

  // RG13 retirée : plus de message orange (l'organisme renseigne ses informations à sa première connexion)
  await expect(page.getByRole('article', { name: 'Convention de formation' })).toBeVisible()
  await expect(page.getByText(/Pensez à remplir/)).toHaveCount(0)

  // CA1 + CA3 : 4 cartes, miniature du vrai document, statut « Modèle d'origine », pas de lien « Rétablir »
  for (const nom of MODELES) {
    const carte = page.getByRole('article', { name: nom })
    await expect(carte.getByRole('link', { name: `Ouvrir ${nom}` }).locator('.doc-variable').first()).toBeAttached()
    await expect(carte).toContainText('Modèle d’origine')
    await expect(carte.getByRole('button', { name: 'Dupliquer' })).toBeEnabled() // SCRUM-218
    await expect(carte.getByRole('button', { name: /Rétablir/ })).toHaveCount(0)
  }

  // Au survol de la miniature : « Ouvrir »
  const miniature = page.getByRole('link', { name: 'Ouvrir Convocation' })
  await miniature.hover()
  await expect(miniature.getByText('Ouvrir', { exact: true })).toBeVisible()

  // CA4 (RG7) : un clic ouvre directement le modèle
  await miniature.click()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types\/convocation$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Convocation', exact: true })).toBeVisible()
})
