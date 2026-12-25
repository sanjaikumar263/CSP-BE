const nodemailer = require('nodemailer');

class EmailService {
  constructor() {
    this.transporter = null;
    this.storeName = process.env.STORE_NAME || 'Chennai Silk Palace';
    this.fromEmail = process.env.EMAIL_FROM || '"Chennai Silk Palace" <orders@chennaisilkpalace.com>';
    this.initTransporter();
  }

  initTransporter() {
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT, 10) || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS
        }
      });
      console.log('📧 SMTP Email Transporter configured for:', process.env.SMTP_HOST);
    } else {
      console.log('ℹ️ SMTP credentials not set in .env. Emails will be logged to console in development preview mode.');
    }
  }

  async sendMail({ to, subject, html, text }) {
    if (!to) return;

    try {
      if (this.transporter) {
        const info = await this.transporter.sendMail({
          from: this.fromEmail,
          to,
          subject,
          text: text || '',
          html
        });
        console.log(`✅ Email dispatched to ${to}: ${info.messageId}`);
        return { success: true, messageId: info.messageId };
      } else {
        console.log(`===================================================`);
        console.log(`📧 [EMAIL PREVIEW DEV LOG]`);
        console.log(`To: ${to}`);
        console.log(`Subject: ${subject}`);
        console.log(`===================================================`);
        return { success: true, preview: true };
      }
    } catch (err) {
      console.error(`❌ Failed to send email to ${to}:`, err.message);
      return { success: false, error: err.message };
    }
  }

  /**
   * Send Order Confirmation Email with COD instructions & Pos Laju tracking
   */
  async sendOrderConfirmationEmail(order) {
    if (!order || !order.customerDetails || !order.customerDetails.email) return;

    const email = order.customerDetails.email;
    const name = order.customerDetails.name || 'Valued Customer';
    const trackingNo = order.shipment?.trackingNumber || 'Manifest Generated';
    const grandTotal = Number(order.totalAmount || 0).toFixed(2);
    const subtotal = Number(order.subtotal || 0).toFixed(2);
    const shippingFee = Number(order.shippingFee || 0).toFixed(2);
    const isCod = String(order.paymentMethod || 'COD').toUpperCase() === 'COD';
    const isPaid = order.paymentStatus === 'Paid';
    const transId = order.paymentDetails?.transactionId || '';

    const itemsHtml = (order.items || []).map(item => `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #e2e8f0;">
          <strong style="color: #0A305D; font-size: 14px;">${item.productName}</strong><br/>
          <span style="color: #64748b; font-size: 12px;">
            ${item.selectedSize ? 'Size: ' + item.selectedSize : ''} 
            ${item.selectedColor ? '• Color: ' + item.selectedColor : ''}
          </span>
        </td>
        <td style="padding: 12px; text-align: center; border-bottom: 1px solid #e2e8f0; color: #334155;">${item.quantity}</td>
        <td style="padding: 12px; text-align: right; border-bottom: 1px solid #e2e8f0; font-weight: bold; color: #0A305D;">MYR ${Number(item.subtotal || item.unitPrice * item.quantity).toFixed(2)}</td>
      </tr>
    `).join('');

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Order Confirmation - ${order.orderNumber}</title>
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <!-- Header -->
          <div style="background-color: #0A305D; padding: 28px 24px; text-align: center;">
            <h1 style="color: #f8fafc; margin: 0; font-size: 22px; letter-spacing: 0.05em;">CHENNAI SILK PALACE</h1>
            <p style="color: #cbd5e1; margin: 6px 0 0; font-size: 13px;">Pure Silk & Traditional Heritage Attire</p>
          </div>

          <!-- Body -->
          <div style="padding: 28px 24px;">
            <div style="text-align: center; margin-bottom: 24px;">
              <span style="display: inline-block; background-color: ${isCod ? '#fef3c7' : '#dcfce7'}; color: ${isCod ? '#b45309' : '#166534'}; font-weight: bold; font-size: 12px; padding: 4px 12px; border-radius: 20px; text-transform: uppercase;">
                ${isCod ? 'Cash on Delivery (COD) Order' : 'Paid Online via iPay88'}
              </span>
              <h2 style="color: #0A305D; margin: 12px 0 4px; font-size: 20px;">Thank You for Your Order, ${name}!</h2>
              <p style="color: #64748b; font-size: 14px; margin: 0;">Order Reference: <strong style="color: #0A305D;">${order.orderNumber}</strong></p>
            </div>

            <!-- Pos Laju Box -->
            <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin-bottom: 24px; text-align: center;">
              <span style="display: block; font-size: 11px; font-weight: bold; color: #166534; text-transform: uppercase;">Pos Malaysia SendParcel PRO Consignment</span>
              <strong style="font-size: 18px; color: #0A305D; letter-spacing: 0.05em;">${trackingNo}</strong>
              <p style="margin: 6px 0 0; font-size: 12px; color: #166534;">Your package is being prepared for Pos Laju dispatch.</p>
            </div>

            <!-- Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px;">
              <thead>
                <tr style="background-color: #f8fafc; text-align: left;">
                  <th style="padding: 10px 12px; color: #64748b;">Item</th>
                  <th style="padding: 10px 12px; text-align: center; color: #64748b;">Qty</th>
                  <th style="padding: 10px 12px; text-align: right; color: #64748b;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
              </tbody>
            </table>

            <!-- Totals Breakdown -->
            <div style="background-color: #f8fafc; padding: 16px; border-radius: 8px; margin-bottom: 24px;">
              <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 13px; color: #475569;">
                <span>Subtotal:</span>
                <span>MYR ${subtotal}</span>
              </div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 13px; color: #475569;">
                <span>Pos Laju Shipping:</span>
                <span>${Number(shippingFee) === 0 ? 'FREE' : 'MYR ' + shippingFee}</span>
              </div>
              <div style="display: flex; justify-content: space-between; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 16px; font-weight: bold; color: #0A305D;">
                <span>${isCod ? 'Total Due on Delivery (COD):' : (isPaid ? 'Total Paid Online (iPay88):' : 'Order Total:')}</span>
                <span>MYR ${grandTotal}</span>
              </div>
            </div>

            <!-- Delivery Address -->
            <div style="border-top: 1px solid #e2e8f0; padding-top: 18px; margin-bottom: 20px; font-size: 13px; color: #334155;">
              <h4 style="margin: 0 0 8px; color: #0A305D;">Delivery Address</h4>
              <p style="margin: 0; line-height: 1.5;">
                ${order.shippingAddress.address}<br/>
                ${order.shippingAddress.postcode} ${order.shippingAddress.city}, ${order.shippingAddress.state}<br/>
                Malaysia<br/>
                Phone: ${order.customerDetails.phone}
              </p>
            </div>

            <!-- Payment Note -->
            ${isCod ? `
            <div style="background-color: #fffbeb; border-left: 4px solid #f59e0b; padding: 14px; border-radius: 4px; font-size: 12.5px; color: #92400e; margin-bottom: 24px;">
              <strong>Important Delivery Note:</strong><br/>
              Please prepare <strong>MYR ${grandTotal}</strong> in exact cash for the Pos Laju dispatch rider upon package handover.
            </div>
            ` : `
            <div style="background-color: #f0fdf4; border-left: 4px solid #16a34a; padding: 14px; border-radius: 4px; font-size: 12.5px; color: #166534; margin-bottom: 24px;">
              <strong>Online Payment Confirmed:</strong><br/>
              Your payment of <strong>MYR ${grandTotal}</strong> via iPay88 has been verified${transId ? ` (Transaction ID: <strong>${transId}</strong>)` : ''}. No cash payment is required on delivery.
            </div>
            `}

            <div style="text-align: center;">
              <a href="https://wa.me/60123456789" style="display: inline-block; padding: 10px 20px; background-color: #16a34a; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 13px; font-weight: bold;">
                WhatsApp Support Inquiry
              </a>
            </div>
          </div>

          <!-- Footer -->
          <div style="background-color: #f1f5f9; padding: 16px; text-align: center; font-size: 11px; color: #64748b;">
            Chennai Silk Palace • No. 1, Jalan Istana, Klang, Selangor • Phone: 03 3372 7272
          </div>
        </div>
      </body>
      </html>
    `;

    return await this.sendMail({
      to: email,
      subject: `Order Confirmed: ${order.orderNumber} (${isCod ? 'Cash on Delivery' : 'Paid via iPay88'}) - Chennai Silk Palace`,
      html
    });
  }

  /**
   * Send Welcome Email upon Customer Registration
   */
  async sendWelcomeEmail(user) {
    if (!user || !user.email) return;

    const name = user.name || 'Valued Customer';
    const html = `
      <!DOCTYPE html>
      <html>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0;">
          <div style="background-color: #0A305D; padding: 28px 24px; text-align: center;">
            <h1 style="color: #f8fafc; margin: 0; font-size: 22px;">CHENNAI SILK PALACE</h1>
            <p style="color: #cbd5e1; margin: 6px 0 0; font-size: 13px;">Welcome to Our Silk Heritage Family</p>
          </div>
          <div style="padding: 28px 24px;">
            <h2 style="color: #0A305D; margin-top: 0;">Welcome, ${name}!</h2>
            <p style="font-size: 14px; line-height: 1.6; color: #475569;">
              Thank you for creating an account with <strong>Chennai Silk Palace</strong>. You can now easily track your orders, view previous purchases, save multiple delivery addresses, and enjoy faster checkout with Cash on Delivery across Malaysia.
            </p>
            <div style="margin: 24px 0; text-align: center;">
              <a href="https://chennaisilkpalace.com/my-orders" style="display: inline-block; padding: 12px 24px; background-color: #0A305D; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 14px;">
                View My Account & Orders
              </a>
            </div>
            <p style="font-size: 12px; color: #94a3b8; text-align: center;">
              If you have any questions, our support team in Klang is available daily from 10:00 AM to 9:30 PM.
            </p>
          </div>
        </div>
      </body>
      </html>
    `;

    return await this.sendMail({
      to: user.email,
      subject: `Welcome to Chennai Silk Palace, ${name}!`,
      html
    });
  }

  /**
   * Send Order Status Update & Shipment Tracking Email
   */
  async sendOrderStatusUpdateEmail(order, note = '') {
    if (!order || !order.customerDetails || !order.customerDetails.email) return;

    const email = order.customerDetails.email;
    const name = order.customerDetails.name || 'Valued Customer';
    const trackingNo = order.shipment?.trackingNumber || '';
    const status = order.orderStatus;

    const html = `
      <!DOCTYPE html>
      <html>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0;">
          <div style="background-color: #0A305D; padding: 24px; text-align: center;">
            <h1 style="color: #f8fafc; margin: 0; font-size: 20px;">CHENNAI SILK PALACE</h1>
            <p style="color: #cbd5e1; margin: 4px 0 0; font-size: 12px;">Order Status Update</p>
          </div>
          <div style="padding: 24px;">
            <h2 style="color: #0A305D; margin-top: 0;">Order Status: ${status}</h2>
            <p style="font-size: 14px; color: #475569;">
              Hello ${name}, your order <strong>${order.orderNumber}</strong> status has been updated to <strong>${status}</strong>.
            </p>
            ${note ? `<p style="font-size: 13px; color: #334155; background-color: #f1f5f9; padding: 10px; border-radius: 6px;">Note: ${note}</p>` : ''}
            
            ${trackingNo ? `
              <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 14px; margin: 20px 0; text-align: center;">
                <span style="font-size: 11px; color: #166534; font-weight: bold; text-transform: uppercase;">Pos Laju Consignment Number</span><br/>
                <strong style="font-size: 16px; color: #0A305D;">${trackingNo}</strong>
              </div>
            ` : ''}

            <p style="font-size: 13px; color: #64748b;">
              Payment Method: <strong>${String(order.paymentMethod || 'COD').toUpperCase() === 'COD' ? 'Cash on Delivery (COD)' : `Online Payment (${order.paymentMethod} - ${order.paymentStatus})`} - MYR ${Number(order.totalAmount).toFixed(2)}</strong>
            </p>
          </div>
        </div>
      </body>
      </html>
    `;

    return await this.sendMail({
      to: email,
      subject: `Order ${order.orderNumber} is now ${status} - Chennai Silk Palace`,
      html
    });
  }
}

module.exports = new EmailService();
