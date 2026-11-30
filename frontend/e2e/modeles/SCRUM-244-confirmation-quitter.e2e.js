// Parcours « Confirmer avant de quitter un document type non enregistré » (SCRUM-244, évolution SCRUM-213) :
// « Quitter sans enregistrer ? » sur « ← Retour » (RG8) et message qui cite les formations ayant leur propre modèle (RG25)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

test('quitter la convocation : sans fenêtre si rien n’a changé, sinon « Continuer » ou « Quitter sans enregistrer »', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/documents-types/convocation')
  const document = page.getByRole('textbox', { name: 'Convocation' })
  await expect(document).toContainText('CONVOCATION')
  const fenetre = page.getByRole('dialog', { name: 'Quitter sans enregistrer ?' })

  // CA1 : sans modification, « ← Retour » revient à la liste sans fenêtre
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types$/)
  await expect(fenetre).toHaveCount(0)

  // CA2 : texte modifié : la fenêtre s'affiche
  await page.getByRole('article', { name: 'Convocation' }).getByRole('link', { name: 'Convocation', exact: true }).click()
  await document.locator('h1').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' AJOUT')
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(fenetre).toContainText('Vos modifications du document seront perdues.')

  // CA3 : « Continuer » : on reste dans l'éditeur avec les modifications
  await fenetre.getByRole('button', { name: 'Continuer' }).click()
  await expect(fenetre).toBeHidden()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types\/convocation$/)
  await expect(document).toContainText('AJOUT')

  // CA4 : « Quitter sans enregistrer » : le document garde sa dernière version enregistrée
  await page.getByRole('button', { name: '← Retour' }).click()
  await fenetre.getByRole('button', { name: 'Quitter sans enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types$/)
  await page.getByRole('article', { name: 'Convocation' }).getByRole('link', { name: 'Convocation', exact: true }).click()
  await expect(document).toContainText('CONVOCATION')
  await expect(document).not.toContainText('AJOUT')

  // CA5 : modifié puis enregistré : « ← Retour » sans fenêtre ; aucune formation n'a son modèle : message seul (RG25)
  await document.locator('h1').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' ENREGISTRÉ')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document type enregistré.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page).toHaveURL(/\/bibliotheque\/documents-types$/)
  await expect(fenetre).toHaveCount(0)

  // RG39 bis : pas de phrase sous le titre ni d'aide dans le panneau Variables
  await page.getByRole('article', { name: 'Convocation' }).getByRole('link', { name: 'Convocation', exact: true }).click()
  await expect(document).toContainText('ENREGISTRÉ')
  await expect(page.getByText(/Modifiez le texte librement|Glissez une variable/)).toHaveCount(0)
})

test('CA6 / RG25 : enregistrer la convocation cite la formation qui garde son propre modèle', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  expect((await page.request.post(`/api/formations/${formation.id}/modeles/CONVOCATION/`, { data: { contenu: '<p>Convocation Excel</p>' } })).status()).toBe(201)

  await page.goto('/bibliotheque/documents-types/convocation')
  const document = page.getByRole('textbox', { name: 'Convocation' })
  await document.locator('h1').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' 2027')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document type enregistré. La formation « Excel intermédiaire » garde son propre modèle.')).toBeVisible()
})
