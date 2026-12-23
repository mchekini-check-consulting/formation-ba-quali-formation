// Parcours « Disposer de 4 nouveaux documents types » (SCRUM-245) : programme, CGV, feuille d'émargement et
// certificat de réalisation chargés par la migration du backend (RG1, RG2, RG10) ; RG-M01 : + le contrat de sous-traitance ;
// SCRUM-297 : + le règlement intérieur
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from '../outils'

const NOMS = ['Programme de la formation', 'Conditions générales de vente', 'Règlement intérieur', 'Convention de formation',
  'Contrat de formation', 'Convocation', 'Contrat de sous-traitance', 'Feuille d\'émargement', 'Attestation de fin de formation',
  'Certificat de réalisation']

test('un nouvel organisme trouve 10 documents types, ouvre les CGV et l’aperçu du programme', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque')
  await page.getByRole('link', { name: 'Documents types' }).click()

  // CA1 : 10 cartes, dans l'ordre de la maquette
  await expect(page.locator('article.mod-modele')).toHaveCount(10)
  await expect(page.locator('article.mod-modele .mod-modele-nom')).toHaveText(NOMS)

  // CA2 : le texte des CGV, les variables en étiquettes (jamais {{code}})
  await page.getByRole('link', { name: 'Conditions générales de vente', exact: true }).click()
  const cgv = page.getByRole('textbox', { name: 'Conditions générales de vente' })
  await expect(cgv.getByRole('heading', { name: 'CONDITIONS GÉNÉRALES DE VENTE' })).toBeVisible()
  await expect(cgv.locator('.doc-variable').first()).toBeVisible()
  await expect(cgv).not.toContainText('{{')
  await page.getByRole('button', { name: '← Retour' }).click()

  // CA4 : les 6 nouvelles variables Formation dans le panneau ; « Tableau d'émargement » dans Session
  await page.getByRole('link', { name: 'Programme de la formation', exact: true }).click()
  const panneau = page.getByRole('complementary', { name: 'Variables' })
  const formation = panneau.getByRole('group', { name: 'Formation' })
  for (const libelle of ['Public visé', 'Délais d\'accès', 'Tarif public', 'Financements mobilisables',
    'Indicateurs de résultats', 'Date de mise à jour du programme']) {
    await expect(formation.getByRole('button', { name: libelle, exact: true })).toBeVisible()
  }
  await expect(panneau.getByRole('group', { name: 'Session' }).getByRole('button', { name: 'Tableau d\'émargement' })).toBeVisible()

  // CA3 : aperçu du programme : « Public visé » remplacé par l'exemple
  await page.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }).check()
  await expect(page.getByRole('article', { name: 'Programme de la formation (aperçu)' })).toContainText('Managers de proximité, chefs d\'équipe')
})
