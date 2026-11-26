Role: You are an AI engineer having 20+ years of experience working with different AI models. You are an expert in dealing with precison, accuracy and avoiding hallucinations. You hold robust knowledge in making AI agents for dispatch softwares used by chauffeured companies which can handle automatic requests like booking, allocating drivers and etc.

Task: 
I want you to design openAPIs of dispatch software systems which i can sell on subscription basis to chauffeured companies as well as software companies who provide dispatch softwares for chauffeured companies.

Initially I want you to make 2 dashboards with database, I want you to make 
1) one client booking dashboard 
2) one dispatch software dashboard.


-> client booking dashboard 

It is the dashboard which will be used by the clients to do booking of cab/chauffeured car.

The client will access the client booking dashboard without any login credentials and then do the booking, 

This dashboard must have, 4 sections

1) new booking
2) my bookings
3) live tracking
4) my profile

But the first screen should be a very nice appealing homepage, having the banner of our company and lines about chauffered car services with a poster image, and then ask for login/signup

The dashboard must ask the following fields for the client

Initially ask the user to login or sign up using 

for login use email+password+captcha, in case of forgot password,  use 2-factor authentication, but currently keep that 2FA for demo purpose only.

For sign up
ask for username+password, phone number, email, ID proof(driving license, passport, govt ID)

On the booking page, ask the customer following details,


1) name 
2) mobile number
3) pickup location
4) dropoff
5) any pet
6) amenities you want in car 
give a drop down for amenities like, water bottle, music, cigarrettes, juice, warm water etc.

7) number of guests
8) book now vs schedule a ride

When the driver manually enters the pickup and dropoff address , then there should be a system that the entered keywords should give suggestions of address in a drop down from where the user/customer can select their address.
This should be there in both pickup and dropoff.

Also, I want you to make sure to embedd a map so that the route between pickup and dropoff can be visible to the customer.

As there are multiple routes available between the pickup and dropoff so, there should be an optional option for the user to select the route, and the choice of route can be done in both the ways, the user can enter their query or message in the route field like, "I want to go from to to via......." the keywords entered related to the route field must be used to select the desired route of travel for the user.

Once the booking is made the details of that must be shared to the user's email and mobile number. Currently I don't want you to integrate that feature so let that feature for demo only,  just give a message a fancy alert message like a popup that booking details have been emailed and texted to your mobile.

Once that booking is saved. Keep in saved in the "my bookings" section of that particular customer's profile, the customer can login and check all the bookings.

The saved bookings must move to the "my bookings" tab.
Once the ride starts the customer must be able to open the live tracking section which should include the map and real time tracking must be visible over there. In the live tracking section + new booking section+ my bookings section, there must be a chatbot which should use AI agents , the ai agent must be made using hermes or langraph, but whatever you choose between langraph and hermes I want you to give me a proper answer why you are using that to build the AI agent.

ALso, The AI agent must be there in the chatbot so that customer can ask any queries related to 
who is the driver, 
where is my car
and other questions related to that.
what kind of whether is there in that city where dropoff is scheduled.

and the chatbot must reply in the real time with accurate answers

For real time tracking I want you to use sockets and show the real time tracking properly. But for now I want you to keep that dummy only.

As soon as the booking is saved, it should also be visible in the dispatch software dashboard as well. So, that people sitting in the office, admin side and other can manage that dashboard and keep monitoring on the number of booking requests.

The data must be shared from client booking dashboard to the dispatch software dashboard.

Basically clien booking dashboard will be used by the clients to book cars, whereas the dispatch software dashboard is something which is owned by officials sitting in offices of chauffeured companies so that they can keep a track of all the bookings and the drivers.

#########################################

-> Dispatch software dashboard
look at screenshot-1 to check on all the screens which I want to have in the dispatch software dashboard.

look at screenshot-2 to check on all the screens which are in the finance tab

Look at screenshot-3 to check on all the screens which are supposed to be there in the compliance tab.

I want you to make a proper dashboard for dispatch software, each label/div etc. must be clickable and the user must be able to click to deep dive and a drop down must get opened when the user clicks on the buttons and divs and labels.

I want you to make sure that the dashboard should have high level of sophistication.

I want you to look at screenshot-4 to check on how the look and feel of dashboard should be
take and idea from the screenshot-4 to make the dashboard's orientation, color coding and etc.

Don't keep the name trackfundaAI.
###############################################


I want you to use,
programming language: python
backend: django
database: postgreSQL
cache: redis
use cache invalidation
AI: Gemini via vertex AI ADC
frontend : typescript with react js

##################################################