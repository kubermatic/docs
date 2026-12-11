import { searchClient } from '@algolia/client-search'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

async function synchronize(client, indexName, records) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Refusing to publish an empty or invalid search index')
  }

  const local = new Map()
  for (const record of records) {
    if (!record || typeof record.objectID !== 'string' || !record.objectID.trim() || local.has(record.objectID)) {
      throw new Error('Every search record must have a unique, non-empty string objectID')
    }
    local.set(record.objectID, record)
  }

  const remote = new Map()
  await client.browseObjects({
    indexName,
    browseParams: { attributesToRetrieve: ['*'] },
    aggregator: ({ hits }) => {
      for (const hit of hits) remote.set(hit.objectID, hit)
    }
  })

  const requests = []
  const counts = { added: 0, updated: 0, deleted: 0, unchanged: 0 }
  for (const [objectID, record] of local) {
    if (!remote.has(objectID)) {
      counts.added++
    } else if (!isDeepStrictEqual(record, remote.get(objectID))) {
      counts.updated++
    } else {
      counts.unchanged++
      continue
    }
    requests.push({ action: 'addObject', body: record })
  }
  for (const objectID of remote.keys()) {
    if (!local.has(objectID)) {
      counts.deleted++
      requests.push({ action: 'deleteObject', body: { objectID } })
    }
  }

  for (let offset = 0; offset < requests.length; offset += 1000) {
    const batch = await client.batch({
      indexName,
      batchWriteParams: { requests: requests.slice(offset, offset + 1000) }
    })
    await client.waitForTask({ indexName, taskID: batch.taskID })
  }
  return counts
}

export const handler = async () => {
  if (!process.env.ALGOLIA_APP_ID || !process.env.ALGOLIA_ADMIN_KEY) {
    console.log('Skipping Algolia index upload for this deploy context: credentials not configured')
    return { statusCode: 204, body: '' }
  }

  try {
    const startedAt = Date.now()
    const appId = required('ALGOLIA_APP_ID')
    const apiKey = required('ALGOLIA_ADMIN_KEY')
    const indexName = required('ALGOLIA_INDEX_NAME')
    const indexFile = resolve(process.cwd(), required('ALGOLIA_INDEX_FILE'))
    const records = JSON.parse(await readFile(indexFile, 'utf8'))
    const counts = await synchronize(searchClient(appId, apiKey), indexName, records)
    console.log('Algolia sync completed:', { ...counts, durationMs: Date.now() - startedAt })
    return { statusCode: 200, body: 'ok' }
  } catch (error) {
    console.error('Algolia indexing failed:', error)
    return { statusCode: 500, body: 'Algolia indexing failed; inspect function logs' }
  }
}
