-- Thuế suất VAT (%) của đơn theo báo giá NCC. Giá đơn lưu chưa VAT (ngân sách, PO tính chưa VAT);
-- đề nghị tạm ứng / thanh toán cộng lại VAT theo thuế suất này để chi đúng số tiền của báo giá. Đơn cũ mặc định 8%.
alter table public.purchase_orders
  add column if not exists vat_rate numeric(5, 2) not null default 8 check (vat_rate >= 0 and vat_rate <= 20);
comment on column public.purchase_orders.vat_rate is 'Thuế suất VAT (%) theo báo giá; đề nghị thanh toán tự tính thuế GTGT = tiền trước thuế × vat_rate.';
