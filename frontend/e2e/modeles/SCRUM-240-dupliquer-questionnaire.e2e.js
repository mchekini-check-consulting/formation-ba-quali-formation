// Parcours « Dupliquer un questionnaire ou un quiz pour une formation » (SCRUM-240) : dupliquer « Satisfaction à
// chaud » pour « BA », tuile et dossier, copie modifiée puis rétablie, BA plus proposée, message RG59 (RG14 à RG17,
// RG35, RG59 à RG61)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

test('dupliquer « Satisfaction à chaud » pour BA, la modifier, la rétablir', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'BA')
  await page.goto('/bibliotheque/questionnaires')
  const carte = page.getByRole('article', { name: 'Satisfaction à chaud' })

  // CA5 : « Dupliquer » › BA : la page de la copie, comme un questionnaire de la Bibliothèque
  await carte.getByRole('button', { name: 'Dupliquer' }).click()
  const fenetre = page.getByRole('dialog', { name: 'Dupliquer « Satisfaction à chaud »' })
  await expect(fenetre).toContainText('Créer une version propre à une formation, à partir de ce questionnaire. L’original ne change pas.')
  await fenetre.getByRole('combobox', { name: 'Formation' }).selectOption({ label: 'BA' })
  await fenetre.getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  await expect(page.locator('.mod-actions button')).toHaveText(['Voir le questionnaire de la Bibliothèque', /Créer un questionnaire/, 'Enregistrer'])
  await expect(page.locator('.mod-entete h1')).toHaveText('Satisfaction à chaudBA')

  // CA1 : « Enregistrer » : retour sur la Bibliothèque, tuile BA, message
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Modèle de la formation « BA » créé.')).toBeVisible()
  await expect(page).toHaveURL(/\/bibliotheque$/)
  await page.getByRole('link', { name: 'Ouvrir le dossier BA' }).click()

  // CA2 : dossier BA : la carte, sans lien « Rétablir »
  const copie = page.getByRole('article', { name: 'Satisfaction à chaud' })
  await expect(copie).toBeVisible()
  await expect(copie.getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' })).toHaveCount(0)

  // CA3 : copie modifiée : le lien apparaît ; rétablie : il disparaît et la carte reste
  await copie.getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Version BA')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Questionnaire enregistré.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '← Retour' }).click()
  await copie.getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }).click()
  await page.getByRole('dialog', { name: 'Rétablir le questionnaire de la Bibliothèque ?' })
    .getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' }).click()
  await expect(page.getByText('Contenu du questionnaire de la Bibliothèque rétabli pour la formation « BA ».')).toBeVisible()
  await expect(copie.getByRole('button', { name: 'Rétablir le questionnaire de la Bibliothèque' })).toHaveCount(0)

  // CA4 : BA n'est plus proposée
  await page.goto('/bibliotheque/questionnaires')
  await carte.getByRole('button', { name: 'Dupliquer' }).click()
  await expect(fenetre).toContainText('Toutes les formations ont déjà leur modèle pour ce questionnaire.')
  await fenetre.getByRole('button', { name: 'Annuler' }).click()

  // CA6 : enregistrer « Satisfaction à chaud » dans la Bibliothèque : le message cite BA
  await carte.getByRole('link', { name: 'Satisfaction à chaud', exact: true }).click()
  await page.getByRole('textbox', { name: 'Question 1', exact: true }).fill('Les informations reçues étaient claires')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Questionnaire enregistré. La formation « BA » garde son propre modèle.')).toBeVisible()
})
