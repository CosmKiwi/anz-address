import { error } from '@sveltejs/kit';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from './$types';

const ALLOWED_FILES = new Set([
	'road_names.bin',
	'corridors.bin',
	'suburbs.bin',
	'strings.bin',
	'numbers.bin',
	'manifest.json'
]);

const INDEX_DIR = path.resolve(process.cwd(), '../../search_index/nz');

export const GET: RequestHandler = async ({ params, request }) => {
	const fileName = params.file;
	if (!fileName || !ALLOWED_FILES.has(fileName)) {
		throw error(404, 'Not found');
	}

	const filePath = path.join(INDEX_DIR, fileName);
	let stat;
	try {
		stat = await fs.stat(filePath);
	} catch {
		throw error(404, `Index artifact ${fileName} not found. Run bun run pack:addresses first.`);
	}

	const contentType = fileName.endsWith('.json')
		? 'application/json; charset=utf-8'
		: 'application/octet-stream';

	const rangeHeader = request.headers.get('range');
	if (rangeHeader) {
		const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
		if (!match) {
			return new Response('Invalid Range header', {
				status: 416,
				headers: { 'Content-Range': `bytes */${stat.size}` }
			});
		}

		const start = Number.parseInt(match[1], 10);
		const end = match[2] ? Math.min(Number.parseInt(match[2], 10), stat.size - 1) : stat.size - 1;

		if (start >= stat.size || start > end) {
			return new Response('Range Not Satisfiable', {
				status: 416,
				headers: { 'Content-Range': `bytes */${stat.size}` }
			});
		}

		const length = end - start + 1;
		const buffer = Buffer.allocUnsafe(length);
		const handle = await fs.open(filePath, 'r');
		try {
			await handle.read(buffer, 0, length, start);
		} finally {
			await handle.close();
		}

		return new Response(buffer, {
			status: 206,
			headers: {
				'Content-Type': contentType,
				'Content-Range': `bytes ${start}-${end}/${stat.size}`,
				'Content-Length': String(length),
				'Accept-Ranges': 'bytes',
				'Cache-Control': 'public, max-age=3600'
			}
		});
	}

	const data = await fs.readFile(filePath);
	return new Response(data, {
		status: 200,
		headers: {
			'Content-Type': contentType,
			'Content-Length': String(stat.size),
			'Accept-Ranges': 'bytes',
			'Cache-Control': 'public, max-age=3600'
		}
	});
};
