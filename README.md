# Appointment Scheduling Automation

This automation handles appointment bookings, reminders, cancellations, waitlist follow-up, and review requests for a service business.

## What The Customer Gets

The customer gets a booking system that runs automatically after someone submits a form.

It can be used for:

- clinics
- salons
- consultants
- repair services
- agencies
- local service businesses
- any business that books appointments

## Customer Flow

### 1. The customer fills out a booking form

The client sends people to a Tally booking form.

The form collects:

- name
- email
- phone
- appointment date and time
- service type

Example:

```text
Name: Sarah Smith
Email: sarah@example.com
Phone: +355691234567
Date/time: 2026-05-20 14:30
Service: consultation
```

### 2. The appointment is saved

As soon as the form is submitted, n8n receives the booking and saves it in PostgreSQL.

The appointment starts with:

```text
status = pending
```

The system also tracks whether reminders and review emails were already sent, so the customer does not receive duplicates.

### 3. The customer receives a confirmation email

The workflow asks Groq AI to write a personalized confirmation email.

The email uses the business settings, such as:

- business name
- location
- tone of voice
- service type
- appointment date and time
- service-specific instructions

Then Gmail sends the confirmation email automatically.

### 4. The customer receives a 24-hour reminder

Every hour, the workflow checks for upcoming appointments.

If an appointment is within the next 24 hours and the 24-hour reminder has not been sent yet, the system sends a reminder email.

After sending, it marks:

```text
reminder_24h_sent = true
```

### 5. The customer receives a 2-hour reminder

Every 30 minutes, the workflow checks for appointments happening soon.

If an appointment is within the next 2 hours and the 2-hour reminder has not been sent yet, the system sends a final reminder email.

After sending, it marks:

```text
reminder_2h_sent = true
```

### 6. The customer can cancel

The reminder and confirmation emails can include a cancellation link.

When the customer clicks the cancellation link:

1. n8n receives the cancellation request.
2. The appointment is marked as cancelled.
3. The workflow checks the waitlist for someone who wants the same time slot.
4. If a waitlist person exists, they receive an email offering the freed slot.

### 7. A waitlist customer can be offered the free slot

When a cancellation creates an opening, the workflow looks for the first matching waitlist person.

The match is based on:

- same service type
- same preferred date and time
- first person in queue

If a match is found, Gmail sends a personalized slot-offer email.

### 8. The customer receives a review request after the appointment

After an appointment is completed, the workflow waits until the review delay has passed.

Example:

```text
Appointment duration: 60 minutes
Review delay: 120 minutes
Review email goes out about 3 hours after appointment start
```

Then the system sends a thank-you email with the Google Maps review link.

After sending, it marks:

```text
review_sent = true
```

### 9. If something breaks, you get an alert

The automation has a separate error workflow.

If the main workflow fails, n8n sends an alert to Gotify.

This helps you catch problems like:

- Gmail credential expired
- Groq API key invalid
- database connection failed
- form payload missing required fields

## What Changes For Each Business

Each client needs their own business configuration.

The main things that change are:

| Setting | Example |
| --- | --- |
| Business name | `Bright Dental Studio` |
| Timezone | `Europe/Tirane` |
| Location | `Rruga Myslym Shyri, Tirana` |
| Support email | `hello@brightdental.example` |
| Email tone | `warm, concise, reassuring` |
| Tally field names | `name`, `email`, `phone`, `datetime`, `service_type` |
| Reschedule link | client booking/reschedule page |
| Google review link | client Google Maps review URL |
| Waitlist claim link | client claim-slot form/page |
| Appointment duration | `60` minutes |
| Review delay | `120` minutes |
| Service instructions | custom notes per service |
| Gmail account | client sending account |

## Example Client Configuration

```env
CLIENT_BUSINESS_NAME=Bright Dental Studio
CLIENT_TIMEZONE=Europe/Tirane
CLIENT_LOCATION=Rruga Myslym Shyri, Tirana
CLIENT_SUPPORT_EMAIL=hello@brightdental.example
CLIENT_EMAIL_TONE=warm, concise, reassuring

TALLY_FIELD_NAME=name
TALLY_FIELD_EMAIL=email
TALLY_FIELD_PHONE=phone
TALLY_FIELD_DATETIME=datetime
TALLY_FIELD_SERVICE_TYPE=service_type

RESCHEDULE_URL=https://clientdomain.com/reschedule
GOOGLE_MAPS_REVIEW_URL=https://g.page/r/client-review-link
WAITLIST_CLAIM_URL=https://clientdomain.com/claim-slot

APPOINTMENT_DURATION_MINUTES=60
REVIEW_DELAY_MINUTES=120
SERVICE_INSTRUCTIONS_JSON={"cleaning":"Please arrive 10 minutes early.","consultation":"Bring any relevant records or notes."}
```

## What The Business Needs To Provide

Before going live, the business should provide:

1. Business name
2. Business address or appointment location
3. Support email
4. Gmail or Google Workspace account for sending emails
5. Tally booking form
6. Reschedule link
7. Cancellation/claim form links if used
8. Google Maps review link
9. List of services
10. Any special instructions per service

## What You Need To Set Up

For each customer, you set up:

1. The Tally form webhook
2. The business configuration values
3. The Gmail credential in n8n
4. The Groq API credential in n8n
5. The Postgres credential in n8n
6. The error workflow
7. A test booking
8. The production webhook connection

## Files In This Folder

```text
appointment-scheduling.workflow.json
appointment-error-handler.workflow.json
schema.sql
TESTING_WORKFLOW.md
tools/build-workflows.js
```

Use `TESTING_WORKFLOW.md` when you are ready to test the workflow end to end.
