package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/connect"
	connecttypes "github.com/aws/aws-sdk-go-v2/service/connect/types"
	"github.com/aws/aws-sdk-go-v2/service/connectcampaignsv2"
	campaignstypes "github.com/aws/aws-sdk-go-v2/service/connectcampaignsv2/types"
)

type mockConnectListInstancesClient struct {
	mock.Mock
}

func (m *mockConnectListInstancesClient) ListInstances(ctx context.Context, params *connect.ListInstancesInput,
	_ ...func(*connect.Options)) (*connect.ListInstancesOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.ListInstancesOutput), args.Error(1)
}

type mockConnectCampaignsV2Client struct {
	mock.Mock
}

func (m *mockConnectCampaignsV2Client) GetConnectInstanceConfig(ctx context.Context,
	params *connectcampaignsv2.GetConnectInstanceConfigInput,
	_ ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.GetConnectInstanceConfigOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcampaignsv2.GetConnectInstanceConfigOutput), args.Error(1)
}

func (m *mockConnectCampaignsV2Client) ListConnectInstanceIntegrations(ctx context.Context,
	params *connectcampaignsv2.ListConnectInstanceIntegrationsInput,
	_ ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.ListConnectInstanceIntegrationsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcampaignsv2.ListConnectInstanceIntegrationsOutput), args.Error(1)
}

func (m *mockConnectCampaignsV2Client) DeleteConnectInstanceIntegration(ctx context.Context,
	params *connectcampaignsv2.DeleteConnectInstanceIntegrationInput,
	_ ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.DeleteConnectInstanceIntegrationOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcampaignsv2.DeleteConnectInstanceIntegrationOutput), args.Error(1)
}

func (m *mockConnectCampaignsV2Client) DeleteConnectInstanceConfig(ctx context.Context,
	params *connectcampaignsv2.DeleteConnectInstanceConfigInput,
	_ ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.DeleteConnectInstanceConfigOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcampaignsv2.DeleteConnectInstanceConfigOutput), args.Error(1)
}

// Test_Mock_ConnectCampaignsV2InstanceConfig_List verifies that only active instances with campaigns
// enabled are listed.
func Test_Mock_ConnectCampaignsV2InstanceConfig_List(t *testing.T) {
	a := assert.New(t)
	connectSvc := new(mockConnectListInstancesClient)
	svc := new(mockConnectCampaignsV2Client)

	connectSvc.On("ListInstances", mock.Anything, mock.Anything).Return(&connect.ListInstancesOutput{
		InstanceSummaryList: []connecttypes.InstanceSummary{
			{Id: ptr.String("with-campaigns"), InstanceStatus: connecttypes.InstanceStatusActive},
			{Id: ptr.String("without-campaigns"), InstanceStatus: connecttypes.InstanceStatusActive},
			{Id: ptr.String("creating"), InstanceStatus: connecttypes.InstanceStatusCreationInProgress},
		},
	}, nil)
	slr := "arn:aws:iam::012345678901:role/aws-service-role/connect-campaigns.amazonaws.com/AWSServiceRoleForConnectCampaigns_x"
	svc.On("GetConnectInstanceConfig", mock.Anything,
		&connectcampaignsv2.GetConnectInstanceConfigInput{ConnectInstanceId: ptr.String("with-campaigns")}).
		Return(&connectcampaignsv2.GetConnectInstanceConfigOutput{
			ConnectInstanceConfig: &campaignstypes.InstanceConfig{ServiceLinkedRoleArn: ptr.String(slr)},
		}, nil)
	svc.On("GetConnectInstanceConfig", mock.Anything,
		&connectcampaignsv2.GetConnectInstanceConfigInput{ConnectInstanceId: ptr.String("without-campaigns")}).
		Return(&connectcampaignsv2.GetConnectInstanceConfigOutput{}, &campaignstypes.ResourceNotFoundException{})

	lister := ConnectCampaignsV2InstanceConfigLister{mockSvc: svc, mockConnectSvc: connectSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Equal("with-campaigns", resources[0].(*ConnectCampaignsV2InstanceConfig).String())
	a.Equal(slr, resources[0].(*ConnectCampaignsV2InstanceConfig).Properties().Get("ServiceLinkedRoleArn"))
	svc.AssertExpectations(t)
}

func Test_Mock_ConnectCampaignsV2InstanceConfig_Remove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockConnectCampaignsV2Client)
	kb := "arn:aws:wisdom:us-east-2:012345678901:knowledge-base/kb"

	mock.InOrder(
		svc.On("ListConnectInstanceIntegrations", mock.Anything, mock.Anything).
			Return(&connectcampaignsv2.ListConnectInstanceIntegrationsOutput{
				IntegrationSummaryList: []campaignstypes.IntegrationSummary{
					&campaignstypes.IntegrationSummaryMemberQConnect{
						Value: campaignstypes.QConnectIntegrationSummary{KnowledgeBaseArn: ptr.String(kb)},
					},
				},
			}, nil),
		svc.On("DeleteConnectInstanceIntegration", mock.Anything, &connectcampaignsv2.DeleteConnectInstanceIntegrationInput{
			ConnectInstanceId: ptr.String("abc"),
			IntegrationIdentifier: &campaignstypes.IntegrationIdentifierMemberQConnect{
				Value: campaignstypes.QConnectIntegrationIdentifier{KnowledgeBaseArn: ptr.String(kb)},
			},
		}).Return(&connectcampaignsv2.DeleteConnectInstanceIntegrationOutput{}, nil),
		svc.On("DeleteConnectInstanceConfig", mock.Anything, &connectcampaignsv2.DeleteConnectInstanceConfigInput{
			ConnectInstanceId:      ptr.String("abc"),
			CampaignDeletionPolicy: campaignstypes.CampaignDeletionPolicyDeleteAll,
		}).Return(&connectcampaignsv2.DeleteConnectInstanceConfigOutput{}, nil),
	)

	r := ConnectCampaignsV2InstanceConfig{svc: svc, ConnectInstanceID: ptr.String("abc")}
	a.Nil(r.Remove(context.TODO()))
	svc.AssertExpectations(t)
}

// Test_Mock_ConnectCampaignsV2InstanceConfig_Remove_InstanceGone verifies that the config is still
// removed once its Connect instance has been deleted and its integrations can no longer be found.
func Test_Mock_ConnectCampaignsV2InstanceConfig_Remove_InstanceGone(t *testing.T) {
	a := assert.New(t)
	svc := new(mockConnectCampaignsV2Client)

	svc.On("ListConnectInstanceIntegrations", mock.Anything, mock.Anything).
		Return(&connectcampaignsv2.ListConnectInstanceIntegrationsOutput{}, &campaignstypes.ResourceNotFoundException{})
	svc.On("DeleteConnectInstanceConfig", mock.Anything, mock.Anything).
		Return(&connectcampaignsv2.DeleteConnectInstanceConfigOutput{}, nil)

	r := ConnectCampaignsV2InstanceConfig{svc: svc, ConnectInstanceID: ptr.String("abc")}
	a.Nil(r.Remove(context.TODO()))
	svc.AssertExpectations(t)
}

func Test_ConnectCampaignsV2_IntegrationIdentifier(t *testing.T) {
	a := assert.New(t)

	profiles := campaignsIntegrationIdentifier(&campaignstypes.IntegrationSummaryMemberCustomerProfiles{
		Value: campaignstypes.CustomerProfilesIntegrationSummary{DomainArn: ptr.String("domain")},
	})
	a.Equal("domain", *profiles.(*campaignstypes.IntegrationIdentifierMemberCustomerProfiles).Value.DomainArn)

	lambda := campaignsIntegrationIdentifier(&campaignstypes.IntegrationSummaryMemberLambda{
		Value: campaignstypes.LambdaIntegrationSummary{FunctionArn: ptr.String("fn")},
	})
	a.Equal("fn", *lambda.(*campaignstypes.IntegrationIdentifierMemberLambda).Value.FunctionArn)

	a.Nil(campaignsIntegrationIdentifier(&campaignstypes.UnknownUnionMember{Tag: "new"}))
}
