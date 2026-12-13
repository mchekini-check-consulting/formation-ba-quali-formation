// Parcours « Ajouter la signature en bas d'un modèle dans la Bibliothèque » (SCRUM-249) : carte « Signature
// électronique » de la convention (pas sur la convocation), zones en bas du document, ordre, paramètres, « Retirer la
// signature », enregistrement, étiquette « À signer », réouverture, copie pour une formation
import { expect, test } from '@playwright/test'
import { creerCompteParApi, creerFormationBrouillon } from '../outils'

const zones = (document) => document.locator('.doc-sgt')
// Titre cliquable de la carte repliable (fermée tant que le document n'a pas de signature)
const bascule = (page) => page.getByRole('button', { name: /^Signature électronique/ })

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
  // CA8 : carte fermée (« Aucune signature ») ; un clic sur le titre l'ouvre, un 2e la referme
  await expect(bascule(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(bascule(page)).toContainText('Aucune signature')
  await bascule(page).click()
  await expect(bascule(page)).toHaveAttribute('aria-expanded', 'true')
  await bascule(page).click()
  await expect(bascule(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(bascule(page)).toContainText('Aucune signature')
  await bascule(page).click()
  await expect(carte.getByText('Yousign connecté · sandbox (test)')).toBeVisible()

  // CA2 + CA3 : entreprise et organisme cochés ; « Peu importe l'ordre » ; deux zones sans numéro en bas
  await expect(carte.getByRole('checkbox', { name: /L’entreprise cliente/ })).toBeChecked()
  await expect(carte.getByRole('checkbox', { name: /L’organisme/ })).toBeChecked()
  await expect(carte.getByRole('radio', { name: /Peu importe l’ordre/ })).toBeChecked()
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await expect(page.getByText('Signature ajoutée en bas du document. Pensez à enregistrer.')).toBeVisible()
  await expect(zones(document)).toHaveText(['Pour l’entreprise', 'Pour l’organisme'])
  // CA9 : carte fermée -> résumé « 2 signataires · dans n’importe quel ordre »
  await bascule(page).click()
  await expect(bascule(page)).toContainText('2 signataires · dans n’importe quel ordre')
  await bascule(page).click()
  await expect(document.getByText('Signatures électroniques · Yousign · dans n’importe quel ordre')).toBeVisible()
  await carte.getByRole('radio', { name: /Dans l’ordre des numéros/ }).check()
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Pour l’organisme'])

  // CA4 : L'apprenant -> 3e zone ; tout décocher -> message, la dernière case reste cochée
  await carte.getByRole('checkbox', { name: /L’apprenant/ }).check()
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Pour l’organisme', '3. Le stagiaire'])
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

  // CA7 : zones remises (organisme puis entreprise, ajoutée à la fin), paramètres choisis, « Enregistrer »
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

  // CA7 : réouverture -> carte ouverte ; signataires, ordre, paramètres et zones conservés
  await page.getByRole('link', { name: 'Convention de formation', exact: true }).click()
  await expect(bascule(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(zones(document)).toHaveText(['1. Pour l’organisme', '2. Pour l’entreprise'])
  await expect(carte.getByRole('checkbox', { name: /L’apprenant/ })).not.toBeChecked()
  await expect(carte.getByRole('radio', { name: /Dans l’ordre des numéros/ })).toBeChecked()
  await expect(carte.getByRole('combobox', { name: 'Vérification du signataire' })).toHaveValue('aucune')
  await expect(carte.getByRole('combobox', { name: 'Expire après' })).toHaveValue('30')
  await expect(carte.getByRole('combobox', { name: 'Relance automatique' })).toHaveValue('0')
  // Fermée : résumé à côté du titre ; le contenu est caché
  await bascule(page).click()
  await expect(bascule(page)).toContainText('2 signataires · dans l’ordre des numéros')
  await expect(carte.getByRole('button', { name: 'Retirer la signature' })).toBeHidden()
})

test('dupliquer pour une formation une convention avec signature : la copie garde le bloc et le réglage', async ({ page }) => {
  await creerCompteParApi(page.request)
  await creerFormationBrouillon(page, 'Management d’équipe')
  await page.goto('/bibliotheque/documents-types/convention')
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await bascule(page).click()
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
  // Évolution SCRUM-249/262 : la copie pour une formation a aussi sa carte, avec la signature du document type
  const carteCopie = page.getByRole('region', { name: 'Signature électronique' })
  await expect(carteCopie.getByRole('checkbox', { name: /L’entreprise cliente/ })).toBeChecked()
  await expect(carteCopie.getByRole('button', { name: 'Retirer la signature' })).toBeVisible()
  const creation = page.waitForResponse((r) => r.request().method() === 'POST' && /\/formations\/\d+\/modeles\/CONVENTION\/$/.test(r.url()))
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  const reponse = await creation
  expect(reponse.status()).toBe(201)
  const enregistree = await reponse.json()
  expect(enregistree.signature).toEqual({ signataires: ['entreprise', 'organisme'], ordre: 'libre', verification: 'email',
    expiration_jours: 14, relance_jours: 3 })
  expect(enregistree.contenu).toContain('class="sigz"')
})

// SCRUM-249 (compléments) : carte lisible : colonne de droite de 340 px, texte des boutons entièrement visible
test('la carte « Signature électronique » est assez large et ses boutons ne sont pas coupés', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/documents-types/convention')
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  const visibleEnEntier = async (bouton) => {
    await expect(bouton).toBeVisible()
    const mesures = await bouton.evaluate((b) => {
      const c = b.closest('section').getBoundingClientRect()
      const r = b.getBoundingClientRect()
      return { deborde: b.scrollWidth > b.clientWidth, dedans: r.left >= c.left && r.right <= c.right }
    })
    expect(mesures).toEqual({ deborde: false, dedans: true })
  }
  // Panneau de droite de 340 px (bordures comprises), mesuré dans la page : à l'écran, l'échelle de 85 % (index.css) le
  // réduit à environ 289 px
  expect(await carte.evaluate((c) => c.offsetWidth)).toBeGreaterThanOrEqual(338)
  await bascule(page).click()
  await visibleEnEntier(carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }))
  if (process.env.CAPTURE_SCRUM249) await carte.screenshot({ path: process.env.CAPTURE_SCRUM249 })
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await visibleEnEntier(carte.getByRole('button', { name: 'Retirer la signature' }))
})

// SCRUM-249 (compléments) : « Qui signe en premier ? » : flèches ↑ ↓ et poignée ; les numéros des zones suivent ;
// un signataire ajouté se met à la fin ; ordre conservé après enregistrement
test('« Qui signe en premier ? » : changer l’ordre avec les flèches et la poignée, puis le retrouver', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/bibliotheque/documents-types/convention')
  const document = page.getByRole('textbox', { name: 'Convention de formation' })
  const carte = page.getByRole('region', { name: 'Signature électronique' })
  await bascule(page).click()
  await carte.getByRole('button', { name: 'Ajouter la signature en bas du document' }).click()
  await expect(carte.getByText('Qui signe en premier ?')).toHaveCount(0)
  await carte.getByRole('radio', { name: /Dans l’ordre des numéros/ }).check()
  const liste = carte.getByRole('list', { name: 'Qui signe en premier ?' })
  await expect(liste.locator('.sig-ordre-nom')).toHaveText(['L’entreprise cliente', 'L’organisme'])

  // CA10 : ↑ de L'organisme -> n° 1, zone n° 1 = organisme
  await liste.getByRole('button', { name: 'Monter L’organisme' }).click()
  await expect(liste.locator('.sig-ordre-nom')).toHaveText(['L’organisme', 'L’entreprise cliente'])
  await expect(zones(document)).toHaveText(['1. Pour l’organisme', '2. Pour l’entreprise'])
  // CA10 (glisser) : l'entreprise glissée en haut, puis l'organisme remis en haut en le glissant
  await liste.getByRole('listitem').nth(1).dragTo(liste.getByRole('listitem').nth(0))
  await expect(zones(document)).toHaveText(['1. Pour l’entreprise', '2. Pour l’organisme'])
  await liste.getByRole('listitem').nth(1).dragTo(liste.getByRole('listitem').nth(0))
  await expect(zones(document)).toHaveText(['1. Pour l’organisme', '2. Pour l’entreprise'])
  // CA11 : L'apprenant coché -> n° 3, sans changer les deux premiers
  await carte.getByRole('checkbox', { name: /L’apprenant/ }).check()
  await expect(zones(document)).toHaveText(['1. Pour l’organisme', '2. Pour l’entreprise', '3. Le stagiaire'])

  // Glisser l'apprenant (3e) à la première place par sa ligne
  await liste.getByRole('listitem').nth(2).dragTo(liste.getByRole('listitem').nth(0))
  await expect(zones(document)).toHaveText(['1. Le stagiaire', '2. Pour l’organisme', '3. Pour l’entreprise'])

  // CA12 : modèle enregistré, document rouvert -> ordre conservé (zones et liste)
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Document type enregistré.', { exact: true })).toBeVisible()
  await page.reload()
  await expect(zones(document)).toHaveText(['1. Le stagiaire', '2. Pour l’organisme', '3. Pour l’entreprise'])
  await expect(liste.locator('.sig-ordre-nom')).toHaveText(['L’apprenant', 'L’organisme', 'L’entreprise cliente'])
  if (process.env.CAPTURE_SCRUM249) await carte.screenshot({ path: process.env.CAPTURE_SCRUM249.replace('.png', '-ordre.png') })
})
