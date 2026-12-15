import { supabase } from '../lib/supabase'

/**
 * Uploads an image to the Supabase Storage bucket for complaints.
 * 
 * Bucket: 'complaint-proofs' (with graceful fallback to 'complaint-photos' if bucket is named differently)
 * Target Folders: 'issue_photos' | 'resolution_photos'
 * 
 * @param {File} file - The file object from file input
 * @param {string} folder - 'issue_photos' | 'resolution_photos'
 * @returns {Promise<string|null>} The public URL of the uploaded image, or null if no file provided
 */
export async function uploadComplaintImage(file, folder = 'issue_photos') {
  if (!file) return null

  const fileExt = file.name ? file.name.split('.').pop() : 'jpg'
  // Standardize folder name without leading/trailing slashes
  const cleanFolder = folder.replace(/^\/+|\/+$/g, '')
  const fileName = `${cleanFolder}/${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${fileExt}`

  // Primary bucket: 'complaint-proofs'
  let targetBucket = 'complaint-proofs'
  let { error: uploadError } = await supabase.storage
    .from(targetBucket)
    .upload(fileName, file, {
      cacheControl: '3600',
      upsert: true
    })

  // If primary bucket doesn't exist or returns 404, fallback to 'complaint-photos'
  if (uploadError && (uploadError.message?.toLowerCase().includes('bucket') || uploadError.statusCode === '404' || uploadError.error === 'Bucket not found')) {
    console.warn(`Bucket '${targetBucket}' not found or error. Attempting fallback bucket 'complaint-photos':`, uploadError.message)
    targetBucket = 'complaint-photos'
    const fallbackRes = await supabase.storage
      .from(targetBucket)
      .upload(fileName, file, {
        cacheControl: '3600',
        upsert: true
      })
    uploadError = fallbackRes.error
  }

  if (uploadError) {
    console.error('Storage upload error:', uploadError)
    throw new Error(`Failed to upload photo: ${uploadError.message}`)
  }

  const { data } = supabase.storage
    .from(targetBucket)
    .getPublicUrl(fileName)

  return data?.publicUrl || null
}

/**
 * Normalizes any image value (whether absolute URL or relative storage path) into an absolute public URL
 * @param {string|null} pathOrUrl 
 * @param {string} bucket 
 * @returns {string|null}
 */
export function getComplaintImageUrl(pathOrUrl, bucket = 'complaint-proofs') {
  if (!pathOrUrl || typeof pathOrUrl !== 'string') return null
  const trimmed = pathOrUrl.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }
  const { data } = supabase.storage.from(bucket).getPublicUrl(trimmed)
  return data?.publicUrl || trimmed
}

