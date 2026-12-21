// SCRUM-110 : relier les objectifs au programme. Parcours complet sur l'écran et le backend : objectifs ajoutés un par un
// (lettre, conseil), séquence reliée par case à cocher, contrôles du programme, pop-up « Valider » puis fiche.
import { expect, test } from '@playwright/test'
import { creerCompteParApi } from './outils'

test('objectifs reliés au programme : contrôles, « Valider quand même » et fiche', async ({ page }) => {
  await creerCompteParApi(page.request)
  await page.goto('/formations/nouvelle')
  await page.getByLabel('Intitulé de la formation').fill('Initiation au métier de Business Analyst')
  await page.getByLabel('Durée (en heures)').fill('7')

  // Bloc « Objectifs » : ajout un par un, lettre, conseil non bloquant (CA1, CA2)
  await page.getByRole('button', { name: 'Objectifs : à remplir' }).click()
  await expect(page.getByRole('heading', { level: 3, name: 'Objectifs pédagogiques' })).toBeVisible()
  await expect(page.getByText('0 objectif', { exact: true })).toBeVisible()
  await page.getByLabel('Nouvel objectif').fill('Rédiger une user story')
  await page.getByRole('button', { name: 'Ajouter un objectif' }).click()
  await page.getByLabel('Nouvel objectif').fill('comprendre le backlog')
  await page.getByLabel('Nouvel objectif').press('Enter')
  await expect(page.getByText('« Comprendre » est difficile à évaluer.', { exact: false })).toBeVisible()
  const objectifs = page.getByRole('list', { name: 'Objectifs pédagogiques' }).getByRole('listitem')
  await expect(objectifs).toHaveCount(2)
  await expect(objectifs.nth(1)).toContainText('BComprendre le backlog')
  await page.getByRole('button', { name: 'Fermer' }).click()

  // Programme : une séquence reliée à A seulement (CA3, CA4)
  await page.getByRole('button', { name: /Créer un programme/ }).click()
  await page.getByRole('button', { name: 'Ajouter une séquence' }).click()
  const sequence = page.locator('#seq-0')
  await sequence.locator('[data-mf="seq"]').fill('Écrire des user stories')
  await sequence.locator('[data-mf="duree"]').fill('7')
  await sequence.locator('[data-mf="contenu"]').fill('Format, critères d’acceptation')
  await sequence.locator('[data-mf="activites"]').fill('Exercices guidés')
  await expect(page.getByText("La séquence 1 n'est reliée à aucun objectif.")).toBeVisible()
  await sequence.getByRole('checkbox', { name: 'A · Rédiger une user story' }).check()
  await expect(sequence.getByText('A · Rédiger une user story', { exact: true }).first()).toBeVisible()
  await expect(page.getByText("L'objectif B n'est travaillé dans aucune séquence.")).toBeVisible()
  await page.getByRole('button', { name: 'Terminer' }).click()

  // « Valider » : l'alerte apparaît dans la pop-up, « Valider quand même » enregistre « Incomplète » (CA7)
  await page.getByRole('button', { name: 'Valider', exact: true }).click()
  const dialogue = page.getByRole('dialog')
  await expect(dialogue.getByRole('heading', { name: 'Il manque des informations pour Qualiopi' })).toBeVisible()
  await expect(dialogue.getByText('L’objectif B n’est travaillé dans aucune séquence')).toBeVisible()
  await dialogue.getByRole('button', { name: 'Valider quand même' }).click()
  await expect(page).toHaveURL(/\/formations$/)

  // Le backend a enregistré les objectifs, les liens et les contrôles
  const [formation] = await (await page.request.get('/api/formations/')).json()
  expect(formation.statut).toBe('INCOMPLETE')
  expect(formation.objectifs.map((o) => [o.lettre, o.libelle, o.sequences])).toEqual([
    ['A', 'Rédiger une user story', [1]], ['B', 'Comprendre le backlog', []]])
  expect(formation.alertes_objectifs.objectifs_sans_sequence).toEqual(['B'])

  // Fiche : « Séquence 1 » pour A, « À relier » pour B, la séquence avec son objectif (CA8)
  await page.goto(`/formations/${formation.id}`)
  const carteObjectifs = page.locator('section[data-t="objectifs"]')
  await expect(carteObjectifs.getByRole('listitem').nth(0)).toContainText('Séquence 1')
  await expect(carteObjectifs.getByRole('listitem').nth(1)).toContainText('À relier')
  await expect(page.locator('section[data-t="programme"]').getByText('A · Rédiger une user story')).toBeVisible()
})
