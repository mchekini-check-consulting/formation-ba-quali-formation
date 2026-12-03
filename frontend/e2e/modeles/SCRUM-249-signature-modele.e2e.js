// Parcours « Ajouter la signature en bas d'un modèle dans la Bibliothèque » (SCRUM-249) : carte « Signature
// électronique » de la convention (pas sur la convocation), zones en bas du document, ordre, paramètres, « Retirer la
// signature », enregistrement, étiquette « À signer », réouverture, copie pour une formation
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

const zones = (document) => document.locator('.doc-sgt')

test('ajouter, régler, retirer puis enregistrer la signature de la convention', async ({ page }) => {
  await creerCompteParApi(page.request)

  // CA1 : pas de carte sur la convocation
  await page.goto('/bibliotheque/documents-types/convocation')
  await expect(page.getByRole('textbox', { name: 'Convocation' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Signature électronique' })).toHaveCount(0)

  // CA1 : carte sur la convention, avec l'état de Yousign (backend des tests : configuration fictive, sandbox)
  await page.goto('/bibliotheque/documents-types/convention')
  const document = page.getByRole('textbox', { name: 'Convention de formation' })
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await expect(carte).toBeVisible()
  await expect(carte.getByText('Yousign connecté · sandbox (test)')).toBeVisible()

  // CA2 + CA3 : entreprise et organisme cochés ; « Peu importe l'ordre » ; deux zones sans numéro en bas
  await expect(carte.getByRole('checkbox', { name: /L’entreprise cliente/ })).toBeChecked()
  await expect(carte.getByRole('checkbox', { name: /L’organisme/ })).toBeChecked()
  await expect(carte.getByRole('radio', { name: /Peu importe l’ordre/ })).toBeChecked()
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await expect(page.getByText('Signature ajoutée en bas du document. Pensez à enregistrer.')).toBeVisible()
  await expect(zones(document)).toHaveText(['Pour l’entreprise', 'Pour l’organisme'])
  await expect(document.getByText('Signatures électroniques · Yousign · dans n’importe quel ordre')).toBeVisible()
  await carte.getByRole('radio', { name: /Dans l’ordre des numéros/ }).check()
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Pour l’organisme'])

  // CA4 : L'apprenant -> 3e zone ; tout décocher -> message, la dernière case reste cochée
  await carte.getByRole('checkbox', { name: /L’apprenant/ }).check()
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Le stagiaire', '3. Pour l’organisme'])
  await carte.getByRole('checkbox', { name: /L’entreprise cliente/ }).uncheck()
  await carte.getByRole('checkbox', { name: /L’apprenant/ }).uncheck()
  await carte.getByRole('checkbox', { name: /L’organisme/ }).click()
  await expect(page.getByText('Gardez au moins une personne qui signe.')).toBeVisible()
  await expect(carte.getByRole('checkbox', { name: /L’organisme/ })).toBeChecked()
  await expect(zones(document)).toHaveText(['Pour l’organisme'])

  // CA5 : « Sans code » -> avertissement
  await carte.getByRole('combobox', { name: 'Vérification du signataire' }).selectOption({ label: 'Sans code' })
  await expect(carte.getByText('Sans code, la preuve de signature est plus faible.')).toBeVisible()

  // CA6 : « Retirer la signature » -> les zones disparaissent
  await carte.getByRole('button', { name: 'Retirer la signature' }).click()
  await expect(zones(document)).toHaveCount(0)

  // CA7 : zones remises (entreprise + organisme, dans l'ordre), paramètres choisis, « Enregistrer »
  await carte.getByRole('checkbox', { name: /L’entreprise cliente/ }).check()
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await carte.getByRole('combobox', { name: 'Expire après' }).selectOption({ label: '30 jours' })
  await carte.getByRole('combobox', { name: 'Relance automatique' }).selectOption({ label: 'Pas de relance' })
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document type enregistré.', { exact: true })).toBeVisible()

  // CA7 : liste des documents types -> « À signer » sur la convention seulement
  await page.getByRole('button', { name: '← Retour' }).click()
  await expect(page.getByRole('article', { name: 'Convention de formation' })).toContainText('À signer')
  await expect(page.getByRole('article', { name: 'Contrat de formation' })).not.toContainText('À signer')

  // CA7 : réouverture -> signataires, ordre, paramètres et zones conservés
  await page.getByRole('link', { name: 'Convention de formation', exact: true }).click()
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Pour l’organisme'])
  await expect(carte.getByRole('checkbox', { name: /L’apprenant/ })).not.toBeChecked()
  await expect(carte.getByRole('radio', { name: /Dans l’ordre des numéros/ })).toBeChecked()
  await expect(carte.getByRole('combobox', { name: 'Vérification du signataire' })).toHaveValue('aucune')
  await expect(carte.getByRole('combobox', { name: 'Expire après' })).toHaveValue('30')
  await expect(carte.getByRole('combobox', { name: 'Relance automatique' })).toHaveValue('0')
})

test('dupliquer pour une formation une convention avec signature : la copie garde le bloc et le réglage', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Management d’équipe')
  await page.goto('/bibliotheque/documents-types/convention')
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document type enregistré.', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '← Retour' }).click()
  await page.getByRole('article', { name: 'Convention de formation' }).getByRole('button', { name: 'Dupliquer' }).click()
  const fenetre = page.getByRole('dialog')
  await fenetre.getByRole('combobox').selectOption({ label: 'Management d’équipe' })
  await fenetre.getByRole('button', { name: 'Créer le modèle de la formation' }).click()
  const copie = page.getByRole('textbox', { name: 'Convention de formation' })
  await expect(zones(copie)).toHaveText(['Pour l’entreprise', 'Pour l’organisme'])
  await expect(page.getByRole('region', { name: 'Signature électronique' })).toHaveCount(0) // hors de cette US
  const creation = page.waitForResponse((r) => r.request().method() === 'POST' && /\/formations\/\d+\/modeles\/CONVENTION\/$/.test(r.url()))
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  const reponse = await creation
  expect(reponse.status()).toBe(201)
  const enregistree = await reponse.json()
  expect(enregistree.signature).toEqual({ signataires: ['entreprise', 'organisme'], ordre: 'libre', verification: 'email',
    expiration_jours: 14, relance_jours: 3 })
  expect(enregistree.contenu).toContain('class="sigz"')
})
