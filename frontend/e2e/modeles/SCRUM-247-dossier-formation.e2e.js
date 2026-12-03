// Parcours « Simplifier le dossier d'une formation et garder ses modèles au rétablissement » (SCRUM-247, évolution du
// parcours de SCRUM-219) : dossier sans étiquette ni texte, lien « Rétablir le document type » seulement si différent,
// rétablir sans supprimer, « Voir le document type » dans l'éditeur (RG4, RG18, RG18 bis, RG19, RG39, RG60)
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

const TEXTES_RETIRES = /Modèle de la formation|Identique au document type|Différent du document type|Document type appliqué/

test('dossier d’une formation : carte sans étiquette, « Rétablir le document type » seulement si différent, la carte reste', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Excel intermédiaire')

  // La formation a seulement sa convocation (duplication, SCRUM-218)
  await page.goto('/bibliotheque/documents-types')
  await page.getByRole('article', { name: 'Convocation' }).getByRole('button', { name: 'Dupliquer' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page).toHaveURL(/\/bibliotheque$/)
  await page.getByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' }).click()

  // CA1 : la carte « Convocation », seule, sans étiquette ni « Document type appliqué » ; pas de « Dupliquer » (RG14)
  const carte = page.getByRole('article', { name: 'Convocation' })
  const retablir = carte.getByRole('button', { name: 'Rétablir le document type' })
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(page.locator('.modeles')).not.toContainText(TEXTES_RETIRES)
  await expect(page.getByRole('button', { name: 'Dupliquer' })).toHaveCount(0)
  // CA2 : juste copiée, identique au document type : pas de lien
  await expect(carte).toBeVisible()
  await expect(retablir).toHaveCount(0)

  // RG7 / RG18 : un clic l'ouvre dans l'éditeur, nom de la formation à côté du titre ; « Voir le document type »
  // ne propose pas « Rétablir » tant que le document est identique
  await carte.getByRole('link', { name: 'Convocation', exact: true }).click()
  const document = page.getByRole('textbox', { name: 'Convocation' })
  await expect(page.locator('.mod-entete h1')).toHaveText('ConvocationExcel intermédiaire')
  await page.getByRole('button', { name: 'Voir le document type' }).click()
  let fenetre = page.getByRole('dialog', { name: 'Convocation · Document type' })
  await expect(fenetre.getByRole('article')).toContainText('CONVOCATION')
  await expect(fenetre.getByRole('button', { name: 'Rétablir le document type' })).toHaveCount(0)
  await fenetre.getByRole('button', { name: 'Fermer' }).first().click()

  // CA3 : convocation modifiée et enregistrée : de retour au dossier, le lien apparaît
  await document.locator('h1').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' EXCEL')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document enregistré pour la formation « Excel intermédiaire ».')).toBeVisible()
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(retablir).toBeVisible()
  await expect(carte).not.toContainText(TEXTES_RETIRES)

  // « Annuler » ne change rien
  await retablir.click()
  await page.getByRole('dialog', { name: 'Rétablir le document type ?' }).getByRole('button', { name: 'Annuler' }).click()
  await expect(retablir).toBeVisible()

  // CA4 / RG19 : rétablir et confirmer : la carte reste, avec le contenu du document type, et le lien disparaît
  await retablir.click()
  const confirmation = page.getByRole('dialog', { name: 'Rétablir le document type ?' })
  await confirmation.getByRole('button', { name: 'Rétablir le document type' }).click()
  await expect(page.getByText('Contenu du document type rétabli pour la formation « Excel intermédiaire ».')).toBeVisible()
  await expect(confirmation).toBeHidden()
  await expect(carte).toBeVisible()
  await expect(carte).not.toContainText('EXCEL')
  await expect(retablir).toHaveCount(0)
  await page.reload()
  await expect(carte).toBeVisible()
  await expect(retablir).toHaveCount(0)

  // RG39 : depuis l'éditeur, après une nouvelle modification, « Voir le document type » › « Rétablir le document type »
  await carte.getByRole('link', { name: 'Convocation', exact: true }).click()
  await document.locator('h1').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' BIS')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document enregistré pour la formation « Excel intermédiaire ».')).toBeVisible()
  await page.getByRole('button', { name: 'Voir le document type' }).click()
  fenetre = page.getByRole('dialog', { name: 'Convocation · Document type' })
  await fenetre.getByRole('button', { name: 'Rétablir le document type' }).click()
  await confirmation.getByRole('button', { name: 'Rétablir le document type' }).click()
  await expect(page.getByText('Contenu du document type rétabli pour la formation « Excel intermédiaire ».')).toBeVisible()
  await expect(document).not.toContainText('BIS')
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Convocation' })).not.toContainText('BIS')

  // CA5 / RG60 : la formation garde son modèle, donc sa tuile ; une formation sans élément propre n'en a pas
  await creerFormationBrouillon(page, 'Management d’équipe')
  await page.goto('/bibliotheque')
  await expect(page.getByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ouvrir le dossier Management d’équipe' })).toHaveCount(0)
})

// « Créer un document » (RG-M34) remplace RG60 : le dossier vide s'ouvre, avec son message et « Créer un document »
test('RG-M34 : l’adresse du dossier d’une formation sans élément propre ouvre le dossier vide', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Management d’équipe')
  const [formation] = await (await page.request.get('/api/formations/')).json()
  await page.goto(`/bibliotheque/formations/${formation.id}`)
  await expect(page.getByText('Aucun document propre à cette formation')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/bibliotheque/formations/${formation.id}$`))
})
