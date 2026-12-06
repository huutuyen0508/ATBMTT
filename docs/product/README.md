# Product Docs

This directory contains current consumer-product behavior derived from real
accepted intent. Harness deliberately ships no fake product domains.

When a user provides a product specification, derive smaller living documents
here instead of keeping one growing specification as the operating manual. Name
files after actual product domains, such as `overview.md`, `billing.md`,
`permissions.md`, or `api-conventions.md`.

## Current Product Contract

Đồ án xây dựng ứng dụng thi trắc nghiệm trực tuyến theo nguyên tắc Privacy by Design. MVP chạy trên Android và cho phép giảng viên xem điểm, lý do cảnh báo để rà soát.

- [PRD v1.0](PRD-Thi-trac-nghiem.docx) mô tả phạm vi MVP, tiêu chí nghiệm thu và lộ trình tuần 3–10.
- [Kế hoạch triển khai](../plans/active/mvp-thi-trac-nghiem.md) theo dõi mốc 10 ngày, phân công, bằng chứng và quyết định cần chốt.

## Update Rule

When behavior changes:

1. Update the affected product document when the expected behavior changed.
2. Update the active execution plan when complex work uses one.
3. Add a lasting decision only when future work must inherit a consequential
   product, architecture, data, security, compatibility, or validation choice.
4. Add or update executable proof that exercises the behavior.

Bounded changes do not require a parallel lifecycle record.
