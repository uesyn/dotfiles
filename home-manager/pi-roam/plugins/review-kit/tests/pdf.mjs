import { deflateSync } from "node:zlib";

// Two regular pages, then an oversized monochrome scan.
export function example() {
	let pdf = "%PDF-1.4\n",
		offsets = [];
	function obj(v) {
		offsets.push(pdf.length);
		pdf += offsets.length + " 0 obj\n" + v + "\nendobj\n";
	}
	obj("<< /Type /Catalog /Pages 2 0 R >>");
	obj("<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 7 0 R] >>");
	for (let i = 0; i < 2; i++)
		obj(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
		);
	obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	const content = "1 0 0 rg 0 0 150 200 re f BT /F1 18 Tf 0 0 0 rg 15 50 Td (Test) Tj ET\n";
	obj(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
	obj(
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /XObject << /Scan 9 0 R >> >> /Contents 8 0 R >>",
	);
	const draw = "300 0 0 200 0 0 cm /Scan Do\n";
	obj(`<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
	const scan = deflateSync(Buffer.alloc((6000 * 6000) / 8)).toString("hex") + ">";
	obj(
		`<< /Type /XObject /Subtype /Image /Width 6000 /Height 6000 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${scan.length} >>\nstream\n${scan}\nendstream`,
	);
	pdf += `xref\n0 10\n0000000000 65535 f \n${offsets.map((x) => String(x).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
	return pdf;
}
