// SCRUM-296 : type de reconnaissance et nature de l'action. Parcours sur l'écran et le backend : bloc « Reconnaissance et
// document remis » en Mixte (RNCP, champs en rouge puis complétés), tuile, fiche, puis programme et contrat d'une session
// (CA7 ; le texte exact des documents est vérifié par test_reconnaissance.py).
import { expect, test } from '@playwright/test'
import { creerCompteParApi, emailUnique } from './outils'

async function creer(requete, chemin, data) {
  const reponse = await requete.post(`/api${chemin}`, { data })
  expect(reponse.status(), await reponse.text()).toBe(201)
  return reponse.json()
}

test('reconnaissance RNCP en Mixte : bloc, fiche et documents de la session', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/formations/nouvelle')
  await page.getByLabel('Intitulé de la formation').fill('Initiation au métier de Business Analyst')
  await page.getByLabel('Durée (en heures)').fill('7')
  await page.getByRole('radio', { name: 'Mixte' }).check()

  // CA2, CA4 : RNCP sans code ni certificateur, part à distance vide : en rouge après « Enregistrer »
  const tuile = page.getByRole('button', { name: /^Reconnaissance et document remis :/ })
  await expect(tuile).toContainText('À compléter')
  await tuile.click()
  await expect(page.getByRole('radio', { name: /^Action de formation\s+Le cas/ })).toBeChecked()
  await page.getByRole('radio', { name: /Certification enregistrée au RNCP/ }).check()
  await page.getByLabel('Document remis en fin de formation').selectOption('Attestation de réalisation')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText('Enregistré. Il reste 3 information(s) à compléter.')).toBeVisible()
  await expect(page.getByLabel('Code de la fiche')).toHaveClass(/err/)
  await page.getByLabel('Code de la fiche').fill('rncp35123')
  await page.getByLabel('Certificateur').fill('Ministère du Travail')
  await page.getByLabel('Part à distance').fill('3 h sur 7 h')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()

  // CA6 : tuile verte avec le type choisi
  await expect(tuile).toHaveAccessibleName('Reconnaissance et document remis : complété')
  await expect(tuile).toContainText('Certification enregistrée au RNCP')
  await page.getByRole('button', { name: 'Valider', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Valider quand même' }).click()
  await expect(page).toHaveURL(/\/formations$/)

  const [formation] = await (await page.request.get('/api/formations/')).json()
  expect(formation.valeurs).toMatchObject({ reconnaissance: 'RNCP', reconnaissance_code: 'RNCP35123',
    certificateur: 'Ministère du Travail', nature_action: 'Action de formation', part_distance: '3 h sur 7 h' })
  expect(formation.blocs_manquants).not.toContain('suivi')
  expect(formation.manques_reconnaissance).toEqual([])

  // RG9 : la fiche
  await page.goto(`/formations/${formation.id}`)
  const carte = page.locator('section[data-t="suivi"]')
  await expect(carte).toContainText('Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail')
  await expect(carte).toContainText('3 h sur 7 h')

  // CA7 : programme et contrat d'une session de cette formation
  const apprenant = await creer(page.request, '/apprenants/', { prenom: 'Camille', nom: 'Dupont', email: emailUnique('apprenant'), statut: 'INDEPENDANT' })
  const formateur = await creer(page.request, '/formateurs/', { specialites: 'Formateur certifié', prenom: 'Nadia', nom: 'Benali', email: emailUnique('formatrice') })
  const session = await creer(page.request, '/sessions/', {
    formation: formation.id, date_debut: '2027-01-12', date_fin: '2027-01-12', duree_heures: '7', modalite: 'MIXTE',
    lieu: 'Lyon', lien_classe_virtuelle: 'https://visio.exemple.fr/ba', nombre_places: 8, formateurs: [formateur.id], apprenants: [apprenant.id],
  })
  for (const type of ['PROGRAMME', 'CONTRAT']) {
    expect((await creer(page.request, `/sessions/${session.id}/documents/${type}/generer`)).nombre).toBe(1)
  }
})
