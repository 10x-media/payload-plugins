import { describe, expect, it } from 'vitest'

import { presignUrl, signRequest } from './sigv4'

/** The credentials and clock of the examples in AWS's SigV4 documentation for S3. */
const AWS_EXAMPLE = {
	accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
	secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
	region: 'us-east-1',
	now: Date.UTC(2013, 4, 24),
}

describe('presignUrl', () => {
	it('matches the presigned GET in the AWS documentation', () => {
		const url = new URL(
			presignUrl({
				...AWS_EXAMPLE,
				method: 'GET',
				url: 'https://examplebucket.s3.amazonaws.com/test.txt',
				expiresIn: 86400,
			})
		)
		expect(url.searchParams.get('X-Amz-Credential')).toBe(
			'AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request'
		)
		expect(url.searchParams.get('X-Amz-Signature')).toBe(
			'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
		)
	})

	it('signs extra headers and query parameters, which the client must send unchanged', () => {
		const base = {
			...AWS_EXAMPLE,
			method: 'PUT' as const,
			url: 'https://de-s3.storage.bunnycdn.com/zone/a%20b.txt?partNumber=1&uploadId=xyz',
			expiresIn: 600,
		}
		const plain = new URL(presignUrl(base))
		const typed = new URL(presignUrl({ ...base, headers: { 'Content-Type': 'text/plain' } }))
		expect(typed.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host')
		expect(typed.searchParams.get('X-Amz-Signature')).not.toBe(
			plain.searchParams.get('X-Amz-Signature')
		)
		expect(typed.searchParams.get('partNumber')).toBe('1')
		expect(typed.pathname).toBe('/zone/a%20b.txt')
	})
})

describe('signRequest', () => {
	it('matches the signed GET with a Range header in the AWS documentation', () => {
		const headers = signRequest({
			...AWS_EXAMPLE,
			method: 'GET',
			url: 'https://examplebucket.s3.amazonaws.com/test.txt',
			headers: { Range: 'bytes=0-9' },
		})
		expect(headers.Authorization).toBe(
			'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
		)
		expect(headers['x-amz-content-sha256']).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
		)
	})
})
