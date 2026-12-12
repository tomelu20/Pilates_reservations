-- Tabela pentru plățile online. Se creează automat la pornirea backend-ului;
-- scriptul e aici doar ca referință / pentru creare manuală în SSMS.
USE pilates;
GO

IF OBJECT_ID('payments') IS NULL
CREATE TABLE payments (
    id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL,
    plan_id VARCHAR(50) NOT NULL,
    plan_name NVARCHAR(255) NOT NULL,
    credits INT NOT NULL,
    valid_days INT NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'ron',
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
    stripe_session_id VARCHAR(255) NOT NULL UNIQUE,
    subscription_id INT NULL,
    created_at DATETIME DEFAULT GETDATE(),
    paid_at DATETIME NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE NO ACTION
);
GO
